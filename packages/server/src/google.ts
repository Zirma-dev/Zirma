/** Google accounts, connected with one click (docs/design/settings-and-connections.md §3.1).
 *
 * There are two OAuth clients of the "Desktop app" type, because Google wants an app's AI kept apart from what its
 * user does by hand (docs/design/google-mcp.md §1): one for the pages, whose token reads and writes the calendar and
 * mail directly, and one for Zirma's AI, marked "AI-powered agent" at Google, whose token is only ever sent to
 * Google's MCP servers. Each is a file as Google Cloud downloads it, `google-oauth-client.json` and
 * `google-ai-client.json`, in the data directory: the user's own. Without one of their own, the two that came with
 * the app are used (`builtInDir`); a pair is never half one and half the other. The secrets in them are not ones
 * Google treats as confidential for installed apps. The pages' can also come from ZIRMA_GOOGLE_CLIENT_ID and
 * ZIRMA_GOOGLE_CLIENT_SECRET.
 *
 * Connecting: the home node starts a one-shot callback server on a random
 * 127.0.0.1 port and returns Google's consent URL; a device opens it in the
 * system browser; Google redirects back with a code, exchanged here with PKCE.
 * The refresh token goes to the secret store; the list of accounts and what
 * each may do (no secrets) is `connections.json` in the data directory, and
 * every change is a `connection.*` event in the world.
 *
 * Each capability asks for its own scopes, only when it is turned on; Google
 * lets the user untick scopes, so a capability counts as on only when all of
 * its scopes were actually granted.
 *
 * Letting the AI in is a second consent, for an account already connected and for no more than the account does.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { recordDomainEvent, userLocale, type Locale, type World } from "@zirma/core";
import type { ConnectFlow, ConnectionsResponse, GoogleAccount, GoogleCapability, GoogleCheck } from "@zirma/protocol";
import { AI_READERS } from "./ai-readers.ts";
import type { SecretStore } from "./secrets.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const SCOPE = "https://www.googleapis.com/auth/";
const IDENTITY = ["openid", "email"];
const FLOW_TIMEOUT_MS = 10 * 60_000;

/** Which calendars the user has. Events are read and changed calendar by calendar, so both capabilities need it, and
 * Google does not give it with `calendar.events`. */
const CALENDAR_LIST = `${SCOPE}calendar.calendarlist.readonly`;
/** What each capability asks for: the narrowest scopes that do it, since Google's review asks why not a narrower one. */
export const GOOGLE_CAPABILITIES = {
  calRead: { scopes: [CALENDAR_LIST, `${SCOPE}calendar.events.readonly`] },
  calWrite: { scopes: [CALENDAR_LIST, `${SCOPE}calendar.events`] },
  mailRead: { scopes: [`${SCOPE}gmail.readonly`] },
  mailModify: { scopes: [`${SCOPE}gmail.modify`] },
  mailSend: { scopes: [`${SCOPE}gmail.send`] },
} as const satisfies Record<GoogleCapability, { scopes: readonly string[] }>;
/** Scopes that hold a narrower one: Google may grant the broader alone. `calendar.readonly` is what Zirma asked for
 * up to v0.1.20, and accounts connected then still have it. */
const HELD_BY: Readonly<Record<string, readonly string[]>> = {
  [CALENDAR_LIST]: [`${SCOPE}calendar.readonly`],
  [`${SCOPE}calendar.events.readonly`]: [`${SCOPE}calendar.readonly`, `${SCOPE}calendar.events`],
  [`${SCOPE}gmail.readonly`]: [`${SCOPE}gmail.modify`],
};
const allows = (granted: readonly string[], scope: string) => [scope, ...(HELD_BY[scope] ?? [])].some((held) => granted.includes(held));
/** What the clients that come with the app may ask for: what Google reviewed them for. Reading mail is not in it. */
const BUILT_IN: readonly GoogleCapability[] = ["calRead", "calWrite", "mailSend"];
/** What the AI has a use for. Stars and the archive are the user's, by hand. */
const FOR_AI: readonly GoogleCapability[] = ["calRead", "calWrite", "mailRead", "mailSend"];
const EVERY = Object.keys(GOOGLE_CAPABILITIES) as GoogleCapability[];
export const isGoogleCapability = (value: unknown): value is GoogleCapability => typeof value === "string" && Object.hasOwn(GOOGLE_CAPABILITIES, value);
export type GoogleStatus = ConnectionsResponse["google"];
type FlowStatus = ConnectFlow;

/** Who a token is for: the pages and what the user does there, or Zirma's AI. */
export type GoogleUse = "pages" | "ai";
const CLIENT_FILE: Record<GoogleUse, string> = { pages: "google-oauth-client.json", ai: "google-ai-client.json" };
const tokenName = (use: GoogleUse, email: string) => (use === "ai" ? `google-ai:${email}` : `google:${email}`);

interface Client { id: string; secret: string }
/** What `connections.json` keeps: no secrets. */
interface Kept { google?: GoogleAccount[]; trainingOff?: Record<string, string> }
interface Clients { source: "environment" | "file" | "built-in"; pages: Client; ai: Client | null }
/** `clientId`: the client it was given to, the only one that can refresh it. Absent from a token of an earlier version. */
interface Token { clientId?: string; refresh: string; access?: string; expires?: number; scopes: string[] }
interface Flow { status: FlowStatus; server: Server; timer: NodeJS.Timeout; use: GoogleUse; account?: string }

export class GoogleError extends Error {
  override readonly name = "GoogleError";
  readonly code: "no_client" | "same_client" | "unknown_account" | "broken" | "busy" | "google";
  constructor(code: GoogleError["code"], message: string) { super(message); this.code = code; }
}

function readClient(dir: string, use: GoogleUse): Client | null {
  const path = join(dir, CLIENT_FILE[use]);
  if (!existsSync(path)) return null;
  try {
    const file = JSON.parse(readFileSync(path, "utf8")) as Record<string, { client_id?: string; client_secret?: string }>;
    const entry = file.installed ?? file.web;
    return entry?.client_id && entry.client_secret ? { id: entry.client_id, secret: entry.client_secret } : null;
  } catch { return null; }
}

/** The pair in use: the user's own, looked for in `dirs`, before the one that came with the app. */
export function loadGoogleClients(dirs: readonly string[], builtInDir?: string): Clients | null {
  const first = (use: GoogleUse) => dirs.reduce<Client | null>((found, dir) => found ?? readClient(dir, use), null);
  const id = process.env.ZIRMA_GOOGLE_CLIENT_ID, secret = process.env.ZIRMA_GOOGLE_CLIENT_SECRET;
  if (id && secret) return { source: "environment", pages: { id, secret }, ai: first("ai") };
  const own = first("pages");
  if (own) return { source: "file", pages: own, ai: first("ai") };
  const builtIn = builtInDir ? readClient(builtInDir, "pages") : null;
  return builtIn ? { source: "built-in", pages: builtIn, ai: readClient(builtInDir!, "ai") } : null;
}

/** Google's no to revoking a grant that is revoked already. Any other 400 says nothing of the grant. */
const alreadyRevoked = async (response: Response): Promise<boolean> => response.status === 400 && ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error === "invalid_token";

const base64url = (buffer: Buffer) => buffer.toString("base64url");

/** The email in an ID token straight from Google's token endpoint over TLS (OpenID Connect allows trusting it unverified there). */
function emailOf(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]!));
const page = (title: string, text: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title><style>body{font:16px/1.6 -apple-system,"PingFang SC",sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f6f3ee;color:#222}
@media(prefers-color-scheme:dark){body{background:#1b1a19;color:#eee}}main{max-width:420px;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}</style>
<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main>`;

/** What the page the browser comes back to says, in the user's language: its heading, then the line under it. */
const SAID: Record<Locale, { done: [string, string]; cancelled: [string, string]; refused(error: string): [string, string]; failed: [string, string]; stale: [string, string] }> = {
  zh: {
    done: ["Zirma 连上了 Google", "可以关掉这个页面，回到 Zirma。"],
    cancelled: ["没有连接", "你在 Google 那边取消了。可以关掉这个页面。"],
    refused: (error) => ["没连上", `Google 返回了错误：${error}`],
    failed: ["没连上", "换 token 的时候出错了。回到 Zirma 再试一次。"],
    stale: ["链接不对", "这不是 Zirma 发起的登录，或者已经过期了。回到 Zirma 重新点一次「连接」。"],
  },
  en: {
    done: ["Zirma is connected to Google", "You can close this page and go back to Zirma."],
    cancelled: ["Not connected", "You cancelled at Google. You can close this page."],
    refused: (error) => ["Not connected", `Google answered with an error: ${error}`],
    failed: ["Not connected", "Something went wrong getting the token. Go back to Zirma and try again."],
    stale: ["This link does not work", "Zirma did not start this sign-in, or it has expired. Go back to Zirma and press Connect again."],
  },
};

export interface GoogleConnectionsOptions {
  dataDir: string;
  secrets: SecretStore;
  /** Where every change is recorded as an event; optional for tests. */
  world?: World;
  /** Where to look for google-oauth-client.json; defaults to the data directory. */
  clientDirs?: string[];
  /** Where the clients that came with the app are, if it has any. */
  builtInDir?: string;
  fetch?: typeof fetch;
  log?: (message: string) => void;
  /** Google ended the access given to the client that came with the app, where the user took it back there or for another
   * reason of Google's: nothing read through it may be kept (forget-account.ts). */
  onEnded?(email: string, use: GoogleUse): void;
}

export class GoogleConnections {
  private readonly options: GoogleConnectionsOptions;
  private readonly fetch: typeof fetch;
  private readonly flows = new Map<string, Flow>();
  private readonly refreshing = new Map<string, Promise<string>>();
  private readonly turns = new Map<string, Promise<unknown>>();
  private readonly indexPath: string;

  constructor(options: GoogleConnectionsOptions) {
    this.options = options;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.indexPath = join(options.dataDir, "connections.json");
  }

  /** One thing at a time with a stored token: what a refresh brings back late may not take the place of what
   * became of the token meanwhile. */
  private alone<T>(key: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.turns.get(key) ?? Promise.resolve()).then(work), over = mine.catch(() => {});
    this.turns.set(key, over);
    void over.then(() => { if (this.turns.get(key) === over) this.turns.delete(key); });
    return mine;
  }

  private clients(): Clients | null {
    return loadGoogleClients(this.options.clientDirs ?? [this.options.dataDir], this.options.builtInDir);
  }

  private kept(): Kept {
    if (!existsSync(this.indexPath)) return {};
    try { return JSON.parse(readFileSync(this.indexPath, "utf8")) as Kept; } catch { return {}; }
  }
  private keep(change: Kept): void {
    const temp = `${this.indexPath}.tmp`;
    writeFileSync(temp, JSON.stringify({ ...this.kept(), ...change }, null, 2), { mode: 0o600 });
    renameSync(temp, this.indexPath);
  }
  private accounts(): GoogleAccount[] { return this.kept().google ?? []; }
  private saveAccounts(google: GoogleAccount[]): void { this.keep({ google }); }

  /** The subscriptions the user said they turned training off for, and when they said so, by provider (ai-readers.ts). */
  trainingOff(): Record<string, string> { return this.kept().trainingOff ?? {}; }
  /** A subscription is signed in to or out of: what was said of the last one is not known of the next. */
  signedInAnew(provider: string): void { if (this.trainingOff()[provider]) this.sayTrainingOff(provider, false); }
  /** The user says whether they did. */
  sayTrainingOff(provider: string, off: boolean): void {
    if (!AI_READERS.some((one) => one.turnOff && one.provider === provider)) throw new GoogleError("google", "This AI service has no such setting Zirma knows of.");
    const { [provider]: before, ...others } = this.trainingOff(), world = this.options.world;
    if (!!before === off) return;
    this.keep({ trainingOff: off ? { ...others, [provider]: new Date().toISOString() } : others });
    world?.tx(() => recordDomainEvent(world, { kind: off ? "model.training_off" : "model.training_unsaid", subject: `model:${provider}`, actor: "user", payload: { provider } }));
  }

  private record(kind: string, email: string, payload: Record<string, unknown>): void {
    const world = this.options.world;
    if (!world) return;
    world.tx(() => recordDomainEvent(world, { kind, subject: `google:${email}`, actor: "user", payload: { provider: "google", account: email, ...payload } }));
  }

  /** Saves an OAuth client the user made in Google Cloud and downloaded (a "Desktop app" client's JSON), so a
   * newcomer never has to find the data directory. Checked before it is written; read again on every use. */
  saveClient(file: unknown, use: GoogleUse = "pages"): GoogleStatus {
    const entry = (file && typeof file === "object" ? (file as Record<string, unknown>).installed : undefined) as { client_id?: unknown; client_secret?: unknown } | undefined;
    if ((file as Record<string, unknown> | null)?.web) throw new GoogleError("google", "This is a web client. Make one of type “Desktop app”.");
    if (!entry || typeof entry.client_id !== "string" || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(entry.client_id) || typeof entry.client_secret !== "string" || !entry.client_secret) {
      throw new GoogleError("google", "This is not a Google OAuth client file.");
    }
    const other = this.clients()?.[use === "ai" ? "pages" : "ai"];
    if (other?.id === entry.client_id) throw new GoogleError("same_client", "The pages and the AI each need a client of their own.");
    const path = join(this.options.dataDir, CLIENT_FILE[use]), temp = `${path}.tmp`;
    writeFileSync(temp, JSON.stringify({ installed: { client_id: entry.client_id, client_secret: entry.client_secret } }, null, 2), { mode: 0o600 });
    renameSync(temp, path);
    return this.status();
  }

  status(): GoogleStatus {
    const clients = this.clients();
    const offers = clients?.source === "built-in" ? BUILT_IN : EVERY;
    return {
      client: { configured: !!clients, source: clients?.source ?? null, offers: [...offers], ai: !!clients?.ai, ...(clients?.source === "built-in" ? this.readers() : {}) },
      accounts: this.accounts().map(({ ai, ...account }) => {
        const capabilities = account.capabilities.filter((capability) => offers.includes(capability));
        // The AI never has more than the account does, whatever it was once given.
        return { ...account, capabilities, ...(ai ? { ai: { ...ai, capabilities: ai.capabilities.filter((capability) => capabilities.includes(capability)) } } : {}) };
      }),
    };
  }

  /** Who may be told what the AI reads, as Settings says it. */
  private readers(): Pick<GoogleStatus["client"], "readers" | "subscriptions"> {
    const off = this.trainingOff();
    return {
      readers: AI_READERS.filter((one) => !one.turnOff).map(({ name }) => name),
      subscriptions: AI_READERS.flatMap(({ provider, name, turnOff }) => (turnOff ? [{ provider, name, ...turnOff, off: !!off[provider] }] : [])),
    };
  }

  /** Starts a sign-in: a new account (no `account`), or more capabilities for one already connected. `ai`: the browser
   * goes straight on to the AI's own, so the user says all they want at once and only answers Google. */
  async start(input: { capabilities: GoogleCapability[]; account?: string; ai?: boolean }): Promise<{ id: string; url: string }> {
    const clients = this.clients();
    if (!clients) throw new GoogleError("no_client", "Zirma has no Google client yet: put google-oauth-client.json in the data directory");
    const { client: { offers }, accounts } = this.status();
    if (input.capabilities.some((capability) => !offers.includes(capability))) throw new GoogleError("google", "The Google connection that comes with Zirma does not do this.");
    const existing = input.account ? accounts.find((account) => account.email === input.account) : undefined;
    if (input.account && !existing) throw new GoogleError("unknown_account", `Not connected: ${input.account}`);
    return this.signIn("pages", clients, clients.pages, [...new Set([...(existing?.capabilities ?? []), ...input.capabilities])], existing, input.ai);
  }

  /** Starts the sign-in that lets Zirma's AI do what the account does already: see it, and change it where Zirma may. */
  async startAi(email: string): Promise<{ id: string; url: string }> {
    const clients = this.clients();
    if (!clients?.ai) throw new GoogleError("no_client", "Zirma's AI has no Google client yet: put google-ai-client.json in the data directory");
    const existing = this.status().accounts.find((account) => account.email === email);
    if (!existing) throw new GoogleError("unknown_account", `Not connected: ${email}`);
    const wanted = existing.capabilities.filter((capability) => FOR_AI.includes(capability));
    if (!wanted.length) throw new GoogleError("google", "Nothing is on for this account that Zirma's AI could use.");
    return this.signIn("ai", clients, clients.ai, wanted, existing);
  }

  private async signIn(use: GoogleUse, clients: Clients, client: Client, wanted: GoogleCapability[], existing?: GoogleAccount, thenAi = false): Promise<{ id: string; url: string }> {
    if ([...this.flows.values()].filter((flow) => flow.status.status === "waiting").length >= 3) throw new GoogleError("busy", "Too many sign-ins in progress; finish or cancel one first");
    const scopes = [...new Set([...IDENTITY, ...wanted.flatMap((capability) => GOOGLE_CAPABILITIES[capability].scopes)])];

    const id = base64url(randomBytes(9));
    const state = base64url(randomBytes(24));
    const verifier = base64url(randomBytes(48));
    const challenge = base64url(createHash("sha256").update(verifier).digest());

    const server = createServer();
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
    const url = `${AUTH_URL}?${new URLSearchParams({
      client_id: client.id, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "),
      code_challenge: challenge, code_challenge_method: "S256", state,
      // A refresh token every time. Earlier grants are kept (incremental authorization) for the pages of the user's own
      // client only: Google adds up what was granted to the whole project, so the AI's token would hold the pages' too.
      access_type: "offline", prompt: "consent", ...(use === "pages" && clients.source !== "built-in" ? { include_granted_scopes: "true" } : {}),
      ...(existing ? { login_hint: existing.email } : {}),
    })}`;

    const finish = (status: FlowStatus) => {
      const flow = this.flows.get(id);
      if (!flow || flow.status.status !== "waiting") return;
      flow.status = status;
      clearTimeout(flow.timer);
      // Closed after the browser has its page; the status stays readable a while.
      setTimeout(() => { server.close(); server.closeAllConnections(); }, 1000).unref();
      setTimeout(() => this.flows.delete(id), 5 * 60_000).unref();
    };

    server.on("request", (req, res) => {
      const callback = new URL(req.url ?? "/", "http://127.0.0.1");
      if (callback.pathname !== "/callback") { res.writeHead(404).end(); return; }
      const said = SAID[this.options.world ? userLocale(this.options.world) : "en"];
      const reply = (status: number, [title, text]: [string, string]) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(page(title, text));
      };
      if (callback.searchParams.get("state") !== state) { reply(400, said.stale); return; }
      const error = callback.searchParams.get("error");
      if (error) {
        finish(error === "access_denied" ? { id, status: "cancelled" } : { id, status: "failed", error });
        reply(200, error === "access_denied" ? said.cancelled : said.refused(error));
        return;
      }
      const code = callback.searchParams.get("code") ?? "";
      this.exchange(use, client, code, verifier, redirectUri, wanted, () => this.flows.get(id)?.status.status === "waiting", existing).then(
        async (done) => {
          // The pages are connected by now, whatever comes of the AI's sign-in.
          const next = thenAi && done.capabilities.some((capability) => FOR_AI.includes(capability)) ? await this.startAi(done.account).catch((failure: unknown) => { this.options.log?.(`google: the AI's sign-in did not start: ${String(failure)}`); return undefined; }) : undefined;
          finish({ id, status: "done", ...done, ...(next ? { next } : {}) });
          if (next) res.writeHead(302, { Location: next.url, "Cache-Control": "no-store" }).end();
          else reply(200, said.done);
        },
        (failure: unknown) => {
          const message = failure instanceof Error ? failure.message : String(failure);
          this.options.log?.(`google sign-in failed: ${message}`);
          finish({ id, status: "failed", error: message });
          reply(500, said.failed);
        },
      );
    });

    const timer = setTimeout(() => finish({ id, status: "failed", error: "Sign-in timed out" }), FLOW_TIMEOUT_MS);
    timer.unref();
    this.flows.set(id, { status: { id, status: "waiting", url }, server, timer, use, ...(existing ? { account: existing.email } : {}) });
    return { id, url };
  }

  flow(id: string): FlowStatus | null {
    return this.flows.get(id)?.status ?? null;
  }

  cancel(id: string): FlowStatus | null {
    const flow = this.flows.get(id);
    if (!flow) return null;
    if (flow.status.status === "waiting") {
      flow.status = { id, status: "cancelled" };
      clearTimeout(flow.timer);
      flow.server.close();
      flow.server.closeAllConnections();
      setTimeout(() => this.flows.delete(id), 5 * 60_000).unref();
    }
    return flow.status;
  }

  /** The sign-ins under way for an account end with what they were for. */
  private cancelFor(email: string, uses: readonly GoogleUse[]): void {
    for (const [id, flow] of this.flows) if (flow.account === email && uses.includes(flow.use)) this.cancel(id);
  }

  /** `wantedStill`: nothing has ended the sign-in since. What Google gives for one that is over is not kept. */
  private async exchange(use: GoogleUse, client: Client, code: string, verifier: string, redirectUri: string, wanted: GoogleCapability[], wantedStill: () => boolean, existing?: GoogleAccount) {
    const response = await this.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: verifier }),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) throw new GoogleError("google", `Token exchange failed: ${String(body.error ?? response.status)}`);
    const email = emailOf(body.id_token);
    if (!email) throw new GoogleError("google", "Google did not say which account this is");
    if (existing && existing.email !== email) throw new GoogleError("google", `You signed in as ${email}, not ${existing.email}`);
    const granted = String(body.scope ?? "").split(/\s+/).filter(Boolean), key = tokenName(use, email);
    await this.alone(key, async () => {
      const previous = await this.readToken(use, email);
      // One given to another client is no use to this one.
      const kept = previous && (previous.clientId ?? client.id) === client.id ? previous.refresh : undefined;
      const refresh = typeof body.refresh_token === "string" ? body.refresh_token : kept;
      if (!refresh) throw new GoogleError("google", "Google did not return a refresh token");
      if (!wantedStill()) throw new GoogleError("google", "This sign-in was ended before Google answered");
      const token: Token = {
        clientId: client.id, refresh, scopes: granted,
        ...(typeof body.access_token === "string" ? { access: body.access_token, expires: Date.now() + Number(body.expires_in ?? 0) * 1000 } : {}),
      };
      this.refreshing.delete(key);
      await this.options.secrets.set(key, JSON.stringify(token));
    });
    if (!wantedStill()) {
      // Ended while it was being put away. One that is for nothing that is connected goes.
      const held = this.accounts().find((account) => account.email === email);
      if (!(use === "ai" ? held?.ai : held)) await this.forgetToken(use, email);
      throw new GoogleError("google", "This sign-in was ended before it was done");
    }

    const capabilities = wanted.filter((capability) => GOOGLE_CAPABILITIES[capability].scopes.every((scope) => allows(granted, scope)));
    const missing = wanted.filter((capability) => !capabilities.includes(capability));
    const accounts = this.accounts().filter((account) => account.email !== email);
    const before = this.accounts().find((account) => account.email === email);
    if (use === "ai") {
      if (!before) throw new GoogleError("unknown_account", `Not connected: ${email}`);
      this.saveAccounts(this.accounts().map((account) => (account.email === email ? { ...account, ai: { capabilities } } : account)));
      this.record("connection.updated", email, { ai: capabilities, ...(missing.length ? { notGranted: missing } : {}) });
      this.options.log?.(`google: Zirma's AI may use ${email} (${capabilities.join(", ") || "nothing"})`);
      return { account: email, capabilities, missing };
    }
    accounts.push({ email, capabilities, connectedAt: before?.connectedAt ?? new Date().toISOString(), ...(before?.ai ? { ai: before.ai } : {}) });
    this.saveAccounts(accounts);
    this.record(before ? "connection.updated" : "connection.connected", email, { capabilities, ...(missing.length ? { notGranted: missing } : {}) });
    this.options.log?.(`google: ${before ? "updated" : "connected"} ${email} (${capabilities.join(", ") || "identity only"})`);
    return { account: email, capabilities, missing };
  }

  /** Turning a capability off needs no Google round trip: Zirma stops using it, its AI too. Turning one on is `start`. */
  disable(email: string, capability: GoogleCapability): GoogleAccount {
    const accounts = this.accounts();
    const account = accounts.find((item) => item.email === email);
    if (!account) throw new GoogleError("unknown_account", `Not connected: ${email}`);
    if (account.capabilities.includes(capability)) {
      account.capabilities = account.capabilities.filter((item) => item !== capability);
      if (account.ai) account.ai.capabilities = account.ai.capabilities.filter((item) => item !== capability);
      this.saveAccounts(accounts);
      this.record("connection.updated", email, { capabilities: account.capabilities, turnedOff: capability });
    }
    return account;
  }

  /** Shuts Zirma's AI out of an account: its token is forgotten here. It is not revoked at Google: both clients
   * are one app to Google, so that could end the pages' access too. Disconnecting the account revokes both. */
  async stopAi(email: string): Promise<GoogleAccount> {
    const find = () => {
      const accounts = this.accounts(), account = accounts.find((item) => item.email === email);
      if (!account) throw new GoogleError("unknown_account", `Not connected: ${email}`);
      return { accounts, account };
    };
    find();
    this.cancelFor(email, ["ai"]);
    await this.forgetToken("ai", email);
    // As they are now: others may have changed while the token went.
    const { accounts, account } = find();
    if (account.ai) {
      delete account.ai;
      this.saveAccounts(accounts);
      this.record("connection.updated", email, { ai: [] });
    }
    return account;
  }

  /** Revokes the grants at Google, then forgets the tokens and the account. `revoked`: Google has said so of every one
   * there was. */
  async disconnect(email: string): Promise<{ revoked: boolean }> {
    if (!this.accounts().some((account) => account.email === email)) throw new GoogleError("unknown_account", `Not connected: ${email}`);
    this.cancelFor(email, ["ai", "pages"]);
    const answers: boolean[] = [];
    for (const use of ["ai", "pages"] as const) {
      const token = await this.readToken(use, email);
      if (!token) continue;
      const response = await this.fetch(REVOKE_URL, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: token.refresh }),
      }).catch(() => null);
      answers.push(!!response && (response.ok || await alreadyRevoked(response)));
      await this.forgetToken(use, email);
    }
    const revoked = answers.length > 0 && answers.every(Boolean);
    this.saveAccounts(this.accounts().filter((account) => account.email !== email));
    this.record("connection.disconnected", email, { revokedAtGoogle: revoked });
    this.options.log?.(`google: disconnected ${email}${revoked ? "" : " (Google did not confirm it is revoked; remove Zirma at myaccount.google.com/permissions)"}`);
    return { revoked };
  }

  private forgetToken(use: GoogleUse, email: string): Promise<void> {
    const key = tokenName(use, email);
    return this.alone(key, async () => {
      this.refreshing.delete(key);
      await this.options.secrets.delete(key);
    });
  }

  private async readToken(use: GoogleUse, email: string): Promise<Token | undefined> {
    const raw = await this.options.secrets.get(tokenName(use, email));
    if (!raw) return undefined;
    try { return JSON.parse(raw) as Token; } catch { return undefined; }
  }

  /** A current access token for an account, refreshed when it is about to expire. Concurrent callers share one
   * refresh request. For modules that call Google. `anew`: refreshed whatever it says, to learn whether it still counts. */
  async accessToken(email: string, use: GoogleUse = "pages", anew = false): Promise<string> {
    const clients = this.clients(), client = clients?.[use];
    if (!client) throw new GoogleError("no_client", "Zirma has no Google client");
    const token = await this.readToken(use, email);
    if (!token) throw new GoogleError("unknown_account", `Not connected: ${email}`);
    // Given to a client that is not the one in use now. One that does not say is from when the user's own was the only kind.
    if (token.clientId ? token.clientId !== client.id : clients.source === "built-in") {
      this.markBroken(use, email);
      throw new GoogleError("broken", "This account was connected with another Google client. Connect it again.");
    }
    if (!anew && token.access && token.expires && token.expires - 60_000 > Date.now()) return token.access;
    const key = tokenName(use, email), inFlight = this.refreshing.get(key);
    if (inFlight) return inFlight;
    const over = () => { if (this.refreshing.get(key) === refresh) this.refreshing.delete(key); };
    const refresh: Promise<string> = (async () => {
      const response = await this.fetch(TOKEN_URL, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        signal: AbortSignal.timeout(20_000),
        body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: token.refresh, grant_type: "refresh_token" }),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const access = await this.alone(key, async () => {
        const stored = await this.readToken(use, email);
        // Forgotten, or given anew, while Google was answering: what it says is of a grant Zirma no longer holds.
        if (stored?.refresh !== token.refresh) return null;
        if (!response.ok || typeof body.access_token !== "string") {
          if (body.error === "invalid_grant") this.markBroken(use, email, clients.source === "built-in");
          throw new GoogleError(body.error === "invalid_grant" ? "broken" : "google", `Refreshing the Google token failed: ${String(body.error ?? response.status)}`);
        }
        await this.options.secrets.set(key, JSON.stringify({ ...stored, access: body.access_token, expires: Date.now() + Number(body.expires_in ?? 0) * 1000 } satisfies Token));
        return body.access_token;
      });
      if (access !== null) return access;
      over();
      return this.accessToken(email, use);
    })().finally(() => over());
    this.refreshing.set(key, refresh);
    return refresh;
  }

  /** Google refused a token that had not run out: whether the access is over shows when a new one is asked for. */
  refused(email: string, use: GoogleUse): void {
    this.accessToken(email, use, true).catch((error: unknown) => this.options.log?.(`google: ${email}: ${error instanceof Error ? error.message : String(error)}`));
  }

  private markBroken(use: GoogleUse, email: string, ended = false): void {
    const accounts = this.accounts();
    const account = accounts.find((item) => item.email === email), part = use === "ai" ? account?.ai : account;
    if (!part || part.broken && (!ended || part.ended)) return;
    part.broken = true;
    if (ended) part.ended = true;
    this.saveAccounts(accounts);
    this.record("connection.broken", email, { ...(use === "ai" ? { ai: true } : {}), ...(ended ? { ended } : {}) });
    if (!ended) return;
    this.options.onEnded?.(email, use);
    // The user takes Zirma's access back at Google in one go, for the pages and the AI.
    const other = use === "ai" ? "pages" : "ai";
    if (account && !(other === "ai" ? account.ai ?? { broken: true } : account).broken) this.refused(email, other);
  }

  /** Reads one small count per capability, to show the connection really works. Read-only; the device words it. */
  async check(email: string): Promise<GoogleCheck> {
    const account = this.status().accounts.find((item) => item.email === email);
    if (!account) throw new GoogleError("unknown_account", `Not connected: ${email}`);
    const access = await this.accessToken(email);
    const get = async (url: string) => {
      const response = await this.fetch(url, { headers: { Authorization: `Bearer ${access}` } });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) throw new GoogleError("google", `${url.split("?")[0]}: ${response.status} ${JSON.stringify(body.error ?? "")}`);
      return body;
    };
    const result: GoogleCheck = {};
    if (account.capabilities.includes("calRead") || account.capabilities.includes("calWrite")) {
      const now = new Date();
      const end = new Date(now.getTime() + 7 * 86_400_000);
      const events = await get(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: now.toISOString(), timeMax: end.toISOString(), singleEvents: "true", maxResults: "50" })}`);
      result.calendar = (events.items as unknown[] | undefined)?.length ?? 0;
    }
    if (account.capabilities.includes("mailRead")) {
      const profile = await get("https://gmail.googleapis.com/gmail/v1/users/me/profile");
      result.gmail = Number(profile.messagesTotal ?? 0);
    }
    return result;
  }

  close(): void {
    for (const id of this.flows.keys()) this.cancel(id);
  }
}
