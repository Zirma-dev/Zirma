import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountsRead, CORE_MIGRATIONS, getRun, listConversations, listEvents, openWorld, readBy, updateSettings, type EnginePort } from "@zirma/core";
import { mailModule, syncMail, type MailSnapshot } from "@zirma/module-mail";
import { listTodos, todoModule } from "@zirma/module-todo";
import type { ConnectFlow, ConnectionsResponse, GoogleCapability, GoogleDisconnected, GoogleKept } from "@zirma/protocol";
import { createHttpServer, openHome } from "../src/index.ts";
import { AI_READERS, readersGuard, runReader } from "../src/ai-readers.ts";
import { googleAiService, googleService } from "../src/google-service.ts";
import { GoogleConnections } from "../src/google.ts";
import { fileStore } from "../src/secrets.ts";

const SCOPE = "https://www.googleapis.com/auth/";
const CAL_LIST = `${SCOPE}calendar.calendarlist.readonly`;
const CAL_READ = `${CAL_LIST} ${SCOPE}calendar.events.readonly`;
/** All there is to turn on, which a client of the user's own may ask for. */
const ALL: GoogleCapability[] = ["calRead", "calWrite", "mailRead", "mailModify", "mailSend"];
const clientFile = (id: string) => JSON.stringify({ installed: { client_id: `${id}.apps.googleusercontent.com`, client_secret: `${id}-secret` } });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "zirma-google-"));
  writeFileSync(join(dataDir, "google-oauth-client.json"), JSON.stringify({ installed: { client_id: "test-client.apps.googleusercontent.com", client_secret: "test-secret" } }));
  const secrets = fileStore(join(dataDir, "secrets.json"));
  const calls: Array<{ url: string; body: URLSearchParams | null; auth: string | null }> = [];
  let granted = `openid ${SCOPE}userinfo.email ${CAL_READ}`;
  let refreshFails = false;
  const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;
  // Stands in for Google: the token endpoint, revoke, and the calendar API.
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    calls.push({ url, body, auth: (init?.headers as Record<string, string> | undefined)?.Authorization ?? null });
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      if (body?.get("grant_type") === "refresh_token") {
        return refreshFails ? json(400, { error: "invalid_grant" }) : json(200, { access_token: "access-2", expires_in: 3600 });
      }
      return json(200, { access_token: "access-1", expires_in: 3600, refresh_token: "refresh-1", scope: granted, id_token: idToken("You@Gmail.com") });
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) return new Response("", { status: 200 });
    if (url.startsWith("https://www.googleapis.com/calendar/")) return json(200, { items: [{}, {}, {}] });
    return json(404, { error: "unexpected" });
  }) as typeof fetch;
  return {
    dataDir, secrets, calls, fakeFetch,
    grant(scopes: string) { granted = scopes; },
    breakRefresh() { refreshFails = true; },
  };
}

/** Plays the browser: follows Google's redirect back to the loopback callback. */
async function callback(url: string, params: Record<string, string>): Promise<Response> {
  const redirect = new URL(new URL(url).searchParams.get("redirect_uri")!);
  for (const [key, value] of Object.entries(params)) redirect.searchParams.set(key, value);
  return fetch(redirect);
}

test("connecting a Google account: consent URL, callback, token in the secret store, only granted capabilities on", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  assert.deepEqual(google.status(), { client: { configured: true, source: "file", offers: ALL, ai: false }, accounts: [] });

  const { id, url } = await google.start({ capabilities: ["calRead", "mailRead"] });
  const auth = new URL(url);
  assert.equal(auth.origin + auth.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(auth.searchParams.get("client_id"), "test-client.apps.googleusercontent.com");
  assert.match(auth.searchParams.get("redirect_uri")!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  assert.equal(auth.searchParams.get("access_type"), "offline");
  assert.equal(auth.searchParams.get("scope"), `openid email ${CAL_READ} ${SCOPE}gmail.readonly`);

  // A callback that is not ours changes nothing.
  assert.equal((await callback(url, { code: "c", state: "wrong" })).status, 400);
  assert.equal(google.flow(id)?.status, "waiting");

  // The user unticked Gmail on the consent page: only the calendar is granted.
  const page = await callback(url, { code: "the-code", state: auth.searchParams.get("state")! });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Zirma is connected to Google/);
  assert.deepEqual(google.flow(id), { id, status: "done", account: "you@gmail.com", capabilities: ["calRead"], missing: ["mailRead"] });

  const exchange = t.calls.find((call) => call.body?.get("grant_type") === "authorization_code")!;
  assert.equal(exchange.body!.get("code"), "the-code");
  assert.ok(exchange.body!.get("code_verifier")!.length >= 43);
  assert.equal(exchange.body!.get("redirect_uri"), auth.searchParams.get("redirect_uri"));

  const stored = JSON.parse((await t.secrets.get("google:you@gmail.com"))!);
  assert.equal(stored.refresh, "refresh-1");
  assert.equal(statSync(join(t.dataDir, "secrets.json")).mode & 0o777, 0o600);
  // The account list has no secrets in it and is readable only by the user.
  assert.equal(statSync(join(t.dataDir, "connections.json")).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(join(t.dataDir, "connections.json"), "utf8"), /refresh|access/);
  assert.deepEqual(google.status().accounts.map((account) => [account.email, account.capabilities]), [["you@gmail.com", ["calRead"]]]);
});

test("more capabilities later ask for the account's existing scopes plus the new one, as that account", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  const first = await google.start({ capabilities: ["calRead"] });
  await callback(first.url, { code: "c1", state: new URL(first.url).searchParams.get("state")! });

  t.grant(`openid ${SCOPE}userinfo.email ${CAL_READ} ${SCOPE}calendar.events`);
  const more = await google.start({ capabilities: ["calWrite"], account: "you@gmail.com" });
  const auth = new URL(more.url);
  assert.equal(auth.searchParams.get("login_hint"), "you@gmail.com");
  assert.equal(auth.searchParams.get("include_granted_scopes"), "true");
  assert.equal(auth.searchParams.get("scope"), `openid email ${CAL_READ} ${SCOPE}calendar.events`);
  await callback(more.url, { code: "c2", state: auth.searchParams.get("state")! });
  assert.deepEqual(google.status().accounts[0].capabilities, ["calRead", "calWrite"]);

  // Turning one off needs no trip to Google.
  google.disable("you@gmail.com", "calWrite");
  assert.deepEqual(google.status().accounts[0].capabilities, ["calRead"]);
});

/** Signs in with what the user turned on, while Google answers that it granted `scopes`; what the sign-in came to. */
async function signIn(t: ReturnType<typeof setup>, google: GoogleConnections, capabilities: GoogleCapability[], scopes: string, account?: string) {
  t.grant(`openid ${SCOPE}userinfo.email ${scopes}`);
  const { id, url } = await google.start({ capabilities, ...(account ? { account } : {}) });
  const asked = new URL(url).searchParams;
  await callback(url, { code: "c", state: asked.get("state")! });
  const flow = google.flow(id);
  assert.ok(flow?.status === "done");
  return { asked: asked.get("scope")!.split(" "), capabilities: flow.capabilities, missing: flow.missing };
}

test("the calendar asks for the list of calendars and their events, never for everything a calendar holds", async (context) => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  // Changing events alone needs the list too: Google does not give it with calendar.events.
  const write = await signIn(t, google, ["calWrite"], `${CAL_LIST} ${SCOPE}calendar.events`);
  assert.deepEqual(write.asked, ["openid", "email", CAL_LIST, `${SCOPE}calendar.events`]);
  assert.deepEqual([write.capabilities, write.missing], [["calWrite"], []]);
});

test("a calendar capability is on only when everything it needs was granted", async (context) => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  // The list was unticked: no calendar could be read, and none chosen to write to.
  const noList = await signIn(t, google, ["calRead", "calWrite"], `${SCOPE}calendar.events.readonly ${SCOPE}calendar.events`);
  assert.deepEqual([noList.capabilities, noList.missing], [[], ["calRead", "calWrite"]]);
  // Changing was unticked: reading still works.
  const readOnly = await signIn(t, google, ["calRead", "calWrite"], CAL_READ);
  assert.deepEqual([readOnly.capabilities, readOnly.missing], [["calRead"], ["calWrite"]]);
  // Leave to change events is leave to see them.
  const viaWrite = await signIn(t, google, ["calRead", "calWrite"], `${CAL_LIST} ${SCOPE}calendar.events`);
  assert.deepEqual([viaWrite.capabilities, viaWrite.missing], [["calRead", "calWrite"], []]);
});

test("an account connected when Zirma asked for the whole calendar keeps it, also when more is turned on", async (context) => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  const before = `${SCOPE}calendar.readonly ${SCOPE}calendar.events`;
  await signIn(t, google, ["calRead", "calWrite"], before);
  assert.deepEqual(google.status().accounts[0].capabilities, ["calRead", "calWrite"]);
  const more = await signIn(t, google, ["mailSend"], `${before} ${SCOPE}gmail.send`, "you@gmail.com");
  assert.deepEqual([more.capabilities, more.missing], [["calRead", "calWrite", "mailSend"], []]);
  assert.ok(!more.asked.includes(`${SCOPE}calendar.readonly`));
  // Nothing has to be signed in again for the calendar to be read.
  assert.deepEqual(await google.check("you@gmail.com"), { calendar: 3 });
});

test("the AI signs in on its own, with a client of its own, and never for more than the account does", async (context) => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  await signIn(t, google, ["calRead", "calWrite", "mailModify"], `${CAL_LIST} ${SCOPE}calendar.events ${SCOPE}gmail.modify`);
  await assert.rejects(google.startAi("you@gmail.com"), { code: "no_client" });
  assert.throws(() => google.saveClient(JSON.parse(clientFile("test-client")), "ai"), { code: "same_client" });
  assert.equal(google.saveClient(JSON.parse(clientFile("ai-client")), "ai").client.ai, true);
  assert.throws(() => google.saveClient(JSON.parse(clientFile("ai-client"))), { code: "same_client" });
  await assert.rejects(google.startAi("other@gmail.com"), { code: "unknown_account" });
  assert.equal(google.status().accounts[0].ai, undefined, "off until the user turns it on");
  await assert.rejects(google.accessToken("you@gmail.com", "ai"), { code: "unknown_account" });

  const ai = async (scopes: string) => {
    t.grant(`openid ${SCOPE}userinfo.email ${scopes}`);
    const { id, url } = await google.startAi("you@gmail.com"), asked = new URL(url).searchParams;
    await callback(url, { code: "c", state: asked.get("state")! });
    return { asked, flow: google.flow(id) };
  };
  const { asked, flow } = await ai(`${CAL_LIST} ${SCOPE}calendar.events`);
  assert.equal(asked.get("client_id"), "ai-client.apps.googleusercontent.com");
  assert.equal(asked.get("scope"), `openid email ${CAL_READ} ${SCOPE}calendar.events`, "the stars are the user's, by hand");
  assert.equal(asked.get("include_granted_scopes"), null, "it would be given what the pages have");
  assert.equal(asked.get("login_hint"), "you@gmail.com");
  assert.deepEqual(flow, { id: flow!.id, status: "done", account: "you@gmail.com", capabilities: ["calRead", "calWrite"], missing: [] });
  const [account] = google.status().accounts;
  assert.deepEqual([account.capabilities, account.ai], [["calRead", "calWrite", "mailModify"], { capabilities: ["calRead", "calWrite"] }]);
  const stored = async (name: string) => JSON.parse((await t.secrets.get(name))!) as { clientId: string };
  assert.deepEqual([(await stored("google:you@gmail.com")).clientId, (await stored("google-ai:you@gmail.com")).clientId], ["test-client.apps.googleusercontent.com", "ai-client.apps.googleusercontent.com"]);

  // Turned off for the account is turned off for the AI; signing in again for the pages leaves the AI as it was.
  google.disable("you@gmail.com", "calWrite");
  assert.deepEqual(google.status().accounts[0].ai, { capabilities: ["calRead"] });
  await signIn(t, google, ["calWrite"], `${CAL_LIST} ${SCOPE}calendar.events ${SCOPE}gmail.modify`, "you@gmail.com");
  assert.deepEqual(google.status().accounts[0].ai, { capabilities: ["calRead"] });

  // Shut out: nothing is revoked, since that could end the pages' access too.
  const revokes = () => t.calls.filter((call) => call.url.includes("/revoke")).length;
  await google.stopAi("you@gmail.com");
  assert.deepEqual([google.status().accounts[0].ai, await t.secrets.get("google-ai:you@gmail.com"), revokes()], [undefined, undefined, 0]);
  assert.equal(await google.accessToken("you@gmail.com"), "access-1");
  await ai(CAL_READ);
  await google.disconnect("you@gmail.com");
  assert.deepEqual([revokes(), await t.secrets.get("google-ai:you@gmail.com"), google.status().accounts], [2, undefined, []]);
});

test("asked for together, the browser goes from the account's sign-in straight to the AI's", async (context) => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  const answer = async (url: string, scopes: string) => {
    t.grant(`openid ${SCOPE}userinfo.email ${scopes}`);
    const asked = new URL(url).searchParams;
    return fetch(`${asked.get("redirect_uri")}?${new URLSearchParams({ code: "c", state: asked.get("state")! })}`, { redirect: "manual" });
  };
  const together = async (scopes: string) => {
    const { id, url } = await google.start({ capabilities: ["calRead", "calWrite"], ai: true });
    const response = await answer(url, scopes), flow = google.flow(id);
    assert.ok(flow?.status === "done");
    return { response, flow };
  };

  // No client for the AI: the account is connected all the same, and the browser is told so.
  const alone = await together(`${CAL_READ} ${SCOPE}calendar.events`);
  assert.deepEqual([alone.response.status, alone.flow.next, google.status().accounts[0].capabilities], [200, undefined, ["calRead", "calWrite"]]);

  google.saveClient(JSON.parse(clientFile("ai-client")), "ai");
  // Nothing allowed at Google: nothing to ask for the AI.
  const nothing = await together("");
  assert.deepEqual([nothing.response.status, nothing.flow.next], [200, undefined]);

  // Only what was allowed is asked for the AI.
  const { response, flow } = await together(CAL_READ);
  assert.deepEqual([response.status, response.headers.get("location"), flow.missing], [302, flow.next!.url, ["calWrite"]]);
  const asked = new URL(flow.next!.url).searchParams;
  assert.deepEqual([asked.get("client_id"), asked.get("login_hint"), asked.get("scope")], ["ai-client.apps.googleusercontent.com", "you@gmail.com", `openid email ${CAL_READ}`]);
  assert.equal(google.status().accounts[0].ai, undefined, "not before the user allows it there");
  assert.equal((await answer(flow.next!.url, CAL_READ)).status, 200);
  assert.equal(google.flow(flow.next!.id)?.status, "done");
  assert.deepEqual(google.status().accounts[0].ai, { capabilities: ["calRead"] });
});

test("the clients that come with the app ask for what Google reviewed, and no more; the user's own come first, as a pair", async (context) => {
  const t = setup(), own = mkdtempSync(join(tmpdir(), "zirma-google-own-")), builtInDir = mkdtempSync(join(tmpdir(), "zirma-google-built-in-"));
  const google = new GoogleConnections({ dataDir: own, secrets: t.secrets, fetch: t.fakeFetch, builtInDir });
  context.after(() => google.close());
  assert.equal(google.status().client.configured, false);
  writeFileSync(join(builtInDir, "google-oauth-client.json"), clientFile("built-in"));
  writeFileSync(join(builtInDir, "google-ai-client.json"), clientFile("built-in-ai"));
  assert.deepEqual(google.status().client, { configured: true, source: "built-in", offers: ["calRead", "calWrite", "mailSend"], ai: true, readers: ["Anthropic API", "OpenAI API", "xAI API", "OpenRouter"],
    subscriptions: [{ provider: "openai-codex", name: "ChatGPT", setting: "Improve the model for everyone", at: "https://chatgpt.com/#settings/DataControls", off: false }] });
  for (const capability of ["mailRead", "mailModify"] as const) await assert.rejects(google.start({ capabilities: [capability] }), { code: "google" });
  t.grant(`openid ${CAL_READ}`);
  const { url } = await google.start({ capabilities: ["calRead"] }), asked = new URL(url).searchParams;
  assert.deepEqual([asked.get("client_id"), asked.get("include_granted_scopes")], ["built-in.apps.googleusercontent.com", null]);
  await callback(url, { code: "c", state: asked.get("state")! });
  assert.equal(await google.accessToken("you@gmail.com"), "access-1");

  // With a client of their own, the one that came with the app is not used for the AI either, and its tokens are no good.
  assert.deepEqual(google.saveClient(JSON.parse(clientFile("mine"))).client, { configured: true, source: "file", offers: ALL, ai: false });
  await assert.rejects(google.accessToken("you@gmail.com"), { code: "broken" });
  assert.equal(google.status().accounts[0].broken, true);
});

test("what Zirma's own client reads is for the AI services on the list, and said to be read; the user's own client is for any", async (context) => {
  const t = setup(), builtInDir = mkdtempSync(join(tmpdir(), "zirma-google-built-in-"));
  writeFileSync(join(builtInDir, "google-oauth-client.json"), clientFile("built-in"));
  writeFileSync(join(builtInDir, "google-ai-client.json"), clientFile("built-in-ai"));
  const connect = async (google: GoogleConnections) => {
    context.after(() => google.close());
    for (const start of [() => google.start({ capabilities: ["calRead"] }), () => google.startAi("you@gmail.com")]) {
      t.grant(`openid ${SCOPE}userinfo.email ${CAL_READ}`);
      const { url } = await start();
      await callback(url, { code: "c", state: new URL(url).searchParams.get("state")! });
    }
    return google;
  };
  let asked = 0;
  const mcp = (async (_input: string | URL | Request, init?: RequestInit) => {
    const { id, method } = JSON.parse(String(init?.body)) as { id: number; method: string };
    if (method === "tools/call") asked++;
    return Response.json({ jsonrpc: "2.0", id, result: method === "server/discover" ? { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } } : { content: [], structuredContent: { calendars: [] } } });
  }) as typeof fetch;
  const read: Array<[string, boolean]> = [], reader = (listed: boolean) => ({ listed, reads: (account: string, guarded: boolean) => { read.push([account, guarded]); } });
  const ask = (service: ReturnType<typeof googleAiService>) => service.open("you@gmail.com", "calendar", (session) => session.call("list_calendars", {}));

  const own = mkdtempSync(join(tmpdir(), "zirma-google-own-")), builtIn = await connect(new GoogleConnections({ dataDir: own, secrets: t.secrets, fetch: t.fakeFetch, builtInDir }));
  assert.equal(googleAiService(builtIn, reader(false), mcp).accounts()[0].unlisted, true);
  await assert.rejects(ask(googleAiService(builtIn, reader(false), mcp)), { name: "ServiceError", code: "unavailable" });
  assert.deepEqual([read, asked], [[], 0], "not even asked for");
  const listed = googleAiService(builtIn, reader(true), mcp);
  assert.deepEqual([listed.accounts()[0].unlisted, listed.accounts()[0].capabilities], [undefined, ["calRead"]]);
  assert.deepEqual(await ask(listed), { calendars: [] });
  assert.deepEqual([read.splice(0), asked], [[["you@gmail.com", true]], 1]);
  await ask(googleAiService(builtIn, undefined, mcp));
  assert.deepEqual([read, asked], [[], 2], "a change being delivered is told to no model");
  assert.equal(readersGuard(() => builtIn).on(), true);

  writeFileSync(join(t.dataDir, "google-ai-client.json"), clientFile("mine-ai"));
  const mine = await connect(new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch, builtInDir }));
  assert.equal(googleAiService(mine, reader(false), mcp).accounts()[0].unlisted, undefined);
  await ask(googleAiService(mine, reader(false), mcp));
  assert.deepEqual([read, readersGuard(() => mine).on()], [[["you@gmail.com", false]], false]);
  for (const one of AI_READERS) assert.ok(one.terms.startsWith("https://") && /^\d{4}-\d{2}-\d{2}$/.test(one.checked) && one.access === (one.turnOff ? "subscription" : "key"), one.name);
});

test("a subscription is on the list once the user says training is off in it, and the accounts stay as they are", (context) => {
  const t = setup(), google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  context.after(() => google.close());
  const accounts = [{ email: "you@gmail.com", capabilities: ["calRead"], connectedAt: "2026-12-01T00:00:00.000Z" }], index = join(t.dataDir, "connections.json");
  writeFileSync(index, JSON.stringify({ google: accounts }));
  const guard = readersGuard(() => google), plan = { provider: "openai-codex", origin: "https://chatgpt.com", access: "subscription" as const };
  const may = () => readBy(guard.readers, plan);
  assert.equal(may(), false);
  google.sayTrainingOff("openai-codex", true);
  assert.equal(may(), true);
  // Said of the plan alone: not of a key at that address, nor of the plan's sign-in sent elsewhere.
  assert.deepEqual([readBy(guard.readers, { ...plan, access: "key" }), readBy(guard.readers, { ...plan, origin: "https://proxy.example" }), readBy(guard.readers, { ...plan, provider: "openai" })], [false, false, false]);
  assert.deepEqual(google.status().accounts, accounts);
  const said = google.trainingOff();
  google.sayTrainingOff("openai-codex", true);
  assert.deepEqual(google.trainingOff(), said, "said again, it stands as it was");
  google.sayTrainingOff("openai-codex", false);
  assert.deepEqual([may(), google.trainingOff(), google.status().accounts], [false, {}, accounts]);
  google.sayTrainingOff("openai-codex", true);
  google.signedInAnew("anthropic");
  assert.equal(may(), true);
  google.signedInAnew("openai-codex");
  assert.equal(may(), false, "another plan may not have it off");
  for (const other of ["openai", "anthropic", "deepseek", "__proto__"]) assert.throws(() => google.sayTrainingOff(other, true), { code: "google" });
  assert.equal(readBy(readersGuard(() => null).readers, plan), false);
});

test("a token from before there were two clients is the user's own client's: kept with it, connected again with the app's", async (context) => {
  const t = setup();
  const before = { refresh: "refresh-0", access: "access-0", expires: Date.now() + 3_600_000, scopes: [] };
  const connected = async (options: { dataDir: string; builtInDir?: string }) => {
    writeFileSync(join(options.dataDir, "connections.json"), JSON.stringify({ google: [{ email: "you@gmail.com", capabilities: ["calRead", "mailRead"], connectedAt: "2026-12-01T00:00:00.000Z" }] }));
    await t.secrets.set("google:you@gmail.com", JSON.stringify(before));
    const google = new GoogleConnections({ ...options, secrets: t.secrets, fetch: t.fakeFetch });
    context.after(() => google.close());
    return google;
  };
  assert.equal(await (await connected({ dataDir: t.dataDir })).accessToken("you@gmail.com"), "access-0");
  const builtInDir = mkdtempSync(join(tmpdir(), "zirma-google-built-in-"));
  writeFileSync(join(builtInDir, "google-oauth-client.json"), clientFile("built-in"));
  const google = await connected({ dataDir: mkdtempSync(join(tmpdir(), "zirma-google-own-")), builtInDir });
  await assert.rejects(google.accessToken("you@gmail.com"), { code: "broken" });
  assert.deepEqual(google.status().accounts[0].capabilities, ["calRead"], "what this client may not ask for is not on");
});

test("cancelling at Google, and cancelling from Zirma, end the sign-in without connecting", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  const denied = await google.start({ capabilities: ["calRead"] });
  await callback(denied.url, { error: "access_denied", state: new URL(denied.url).searchParams.get("state")! });
  assert.equal(google.flow(denied.id)?.status, "cancelled");

  const xss = await google.start({ capabilities: ["calRead"] });
  const xssPage = await callback(xss.url, { error: "<script>alert(1)</script>", state: new URL(xss.url).searchParams.get("state")! });
  const html = await xssPage.text();
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const abandoned = await google.start({ capabilities: ["calRead"] });
  assert.equal(google.cancel(abandoned.id)?.status, "cancelled");
  await assert.rejects(callback(abandoned.url, { code: "c", state: "s" }));
  assert.deepEqual(google.status().accounts, []);
});

test("access tokens refresh when expired; a refused refresh marks the account broken", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  const flow = await google.start({ capabilities: ["calRead"] });
  await callback(flow.url, { code: "c", state: new URL(flow.url).searchParams.get("state")! });

  assert.equal(await google.accessToken("you@gmail.com"), "access-1");
  const stored = JSON.parse((await t.secrets.get("google:you@gmail.com"))!);
  await t.secrets.set("google:you@gmail.com", JSON.stringify({ ...stored, expires: Date.now() - 1 }));
  assert.equal(await google.accessToken("you@gmail.com"), "access-2");
  // Concurrent callers seeing an expired token share a single refresh POST.
  await t.secrets.set("google:you@gmail.com", JSON.stringify({ ...stored, expires: Date.now() - 1 }));
  const refreshesBefore = t.calls.filter((call) => call.body?.get("grant_type") === "refresh_token").length;
  const both = await Promise.all([google.accessToken("you@gmail.com"), google.accessToken("you@gmail.com")]);
  assert.deepEqual(both, ["access-2", "access-2"]);
  assert.equal(t.calls.filter((call) => call.body?.get("grant_type") === "refresh_token").length, refreshesBefore + 1);
  assert.deepEqual(await google.check("you@gmail.com"), { calendar: 3 });
  assert.equal(t.calls.at(-1)!.auth, "Bearer access-2");

  await t.secrets.set("google:you@gmail.com", JSON.stringify({ ...stored, access: undefined }));
  t.breakRefresh();
  await assert.rejects(google.accessToken("you@gmail.com"), { name: "GoogleError", code: "broken" });
  assert.equal(google.status().accounts[0].broken, true);
});

test("access Google ended to the app's own client is told apart, once, and the other grant is looked at too; to the user's own it only needs reconnecting", async (context) => {
  for (const builtIn of [true, false]) {
    const t = setup(), ended: string[] = [], dir = mkdtempSync(join(tmpdir(), "zirma-google-clients-"));
    for (const [name, id] of [["google-oauth-client.json", "pages"], ["google-ai-client.json", "ai"]]) writeFileSync(join(dir, name), clientFile(id));
    const google = new GoogleConnections({
      ...(builtIn ? { dataDir: mkdtempSync(join(tmpdir(), "zirma-google-own-")), builtInDir: dir } : { dataDir: dir }), secrets: t.secrets, fetch: t.fakeFetch, onEnded: (email, use) => ended.push(`${email} ${use}`),
    });
    context.after(() => google.close());
    for (const start of [() => google.start({ capabilities: ["calRead"] }), () => google.startAi("you@gmail.com")]) {
      const { url } = await start();
      await callback(url, { code: "c", state: new URL(url).searchParams.get("state")! });
    }
    t.breakRefresh();
    // Google refuses a token that has not run out: the user took the access back there.
    const refusing = (async () => new Response("{}", { status: 401 })) as typeof fetch;
    const { get } = await googleService(google, refusing).session("you@gmail.com");
    await assert.rejects(get("https://www.googleapis.com/calendar/v3/users/me/calendarList"), { code: "reconnect" });
    while (!google.status().accounts[0].broken || builtIn && !google.status().accounts[0].ai!.broken) await new Promise((resolve) => setTimeout(resolve, 5));
    const [{ broken, ended: over, ai }] = google.status().accounts;
    assert.deepEqual([broken, over, ai], builtIn ? [true, true, { capabilities: ["calRead"], broken: true, ended: true }] : [true, undefined, { capabilities: ["calRead"] }]);
    await assert.rejects(google.accessToken("you@gmail.com", "ai", true), { code: "broken" });
    assert.deepEqual(ended, builtIn ? ["you@gmail.com pages", "you@gmail.com ai"] : []);
    // Connected again it is as any other.
    const { url } = await google.start({ capabilities: ["calRead"], account: "you@gmail.com" });
    await callback(url, { code: "c", state: new URL(url).searchParams.get("state")! });
    assert.deepEqual([google.status().accounts[0].broken, google.status().accounts[0].ended], [undefined, undefined]);
  }
});

/** An account with its AI let in, both tokens run out, and Google answering when the test says so. */
async function slowGoogle(answer: (url: string, body: URLSearchParams | null) => Promise<Response>) {
  const t = setup(), EMAIL = "you@gmail.com", asked: string[] = [];
  writeFileSync(join(t.dataDir, "google-ai-client.json"), clientFile("ai"));
  const old = (refresh: string, clientId: string) => JSON.stringify({ clientId, refresh, access: "old", expires: 1, scopes: [] });
  await t.secrets.set(`google:${EMAIL}`, old("pages-1", "test-client.apps.googleusercontent.com"));
  await t.secrets.set(`google-ai:${EMAIL}`, old("ai-1", "ai.apps.googleusercontent.com"));
  writeFileSync(join(t.dataDir, "connections.json"), JSON.stringify({ google: [{ email: EMAIL, capabilities: ["calRead"], connectedAt: "2027-01-01T00:00:00.000Z", ai: { capabilities: ["calRead"] } }] }));
  const google = new GoogleConnections({
    dataDir: t.dataDir, secrets: t.secrets,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => { asked.push(String(input)); return answer(String(input), init?.body instanceof URLSearchParams ? init.body : null); }) as typeof fetch,
  });
  const stored = async (use: "ai" | "pages") => JSON.parse((await t.secrets.get(use === "ai" ? `google-ai:${EMAIL}` : `google:${EMAIL}`)) ?? "null") as { refresh: string; access?: string } | null;
  return { ...t, google, EMAIL, asked, stored, give: (use: "ai" | "pages", refresh: string) => t.secrets.set(use === "ai" ? `google-ai:${EMAIL}` : `google:${EMAIL}`, JSON.stringify({ clientId: use === "ai" ? "ai.apps.googleusercontent.com" : "test-client.apps.googleusercontent.com", refresh, access: "anew", expires: Date.now() + 3_600_000, scopes: [] })) };
}
const later = () => { const asked = Promise.withResolvers<void>(), answer = Promise.withResolvers<Response>(); return { asked, answer }; };

test("a refresh Google answers late puts nothing back that was forgotten meanwhile, and is no word on a grant given anew", async () => {
  for (const [use, end] of [["ai", "stopAi"], ["ai", "disconnect"], ["pages", "disconnect"]] as const) {
    const wait = later();
    const { google, EMAIL, stored } = await slowGoogle(async (url) => { if (url.endsWith("/revoke")) return new Response(""); wait.asked.resolve(); return wait.answer.promise; });
    const refreshing = google.accessToken(EMAIL, use);
    await wait.asked.promise;
    await google[end](EMAIL);
    wait.answer.resolve(Response.json({ access_token: "late", expires_in: 3600 }));
    await assert.rejects(refreshing, { code: "unknown_account" }, "and whoever waited for it is not handed it");
    assert.equal(await stored(use), null, `${use} after ${end}`);
    assert.equal(google.status().accounts.some((account) => use === "pages" || !!account.ai), false);
  }
  // Signed in again while the old grant was being refused: the new one is not broken, and is what the caller gets.
  const wait = later();
  const { google, EMAIL, stored, give } = await slowGoogle(async () => { wait.asked.resolve(); return wait.answer.promise; });
  const refreshing = google.accessToken(EMAIL, "ai");
  await wait.asked.promise;
  await give("ai", "ai-2");
  wait.answer.resolve(Response.json({ error: "invalid_grant" }, { status: 400 }));
  assert.equal(await refreshing, "anew");
  assert.deepEqual([(await stored("ai"))!.refresh, google.status().accounts[0].ai!.broken], ["ai-2", undefined]);
});

test("a sign-in that is over when Google answers, or whose account is, connects nothing", async () => {
  const idToken = `x.${Buffer.from(JSON.stringify({ email: "you@gmail.com" })).toString("base64url")}.y`;
  for (const end of ["stopAi", "disconnect", "cancel"] as const) {
    const wait = later();
    const { google, EMAIL, stored } = await slowGoogle(async (url) => { if (url.endsWith("/revoke")) return new Response(""); wait.asked.resolve(); return wait.answer.promise; });
    await google.stopAi(EMAIL);
    const { id, url } = await google.startAi(EMAIL);
    const browser = callback(url, { code: "c", state: new URL(url).searchParams.get("state")! }).catch(() => null);
    await wait.asked.promise;
    if (end === "cancel") google.cancel(id); else await google[end](EMAIL);
    wait.answer.resolve(Response.json({ access_token: "a", expires_in: 3600, refresh_token: "ai-2", scope: `openid ${CAL_READ}`, id_token: idToken }));
    await browser;
    // The answer is taken in after the browser was let go of.
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual([google.flow(id)!.status, await stored("ai"), google.status().accounts.map((account) => !!account.ai)], ["cancelled", null, end === "disconnect" ? [] : [false]], end);
  }
});

test("access counts as revoked at Google only when Google has said so of both grants", async () => {
  const gone = () => Response.json({ error: "invalid_token", error_description: "Token expired or revoked" }, { status: 400 });
  const cases: Array<[() => Response, () => Response, boolean]> = [
    [() => new Response(""), () => new Response(""), true],
    // Both are one app to Google, so the first may have ended the second.
    [() => new Response(""), gone, true],
    [() => { throw new TypeError("offline"); }, () => new Response(""), false],
    [() => new Response(""), () => { throw new TypeError("offline"); }, false],
    [() => new Response(""), () => Response.json({ error: "invalid_request" }, { status: 400 }), false],
    [() => new Response("nothing to read", { status: 400 }), () => new Response(""), false],
    [() => new Response("", { status: 503 }), gone, false],
  ];
  for (const [n, [ai, pages, revoked]] of cases.entries()) {
    const { google, EMAIL, stored } = await slowGoogle(async (_url, body) => (body!.get("token") === "ai-1" ? ai() : pages()));
    assert.deepEqual([await google.disconnect(EMAIL), await stored("ai"), await stored("pages"), google.status().accounts], [{ revoked }, null, null, []], `case ${n}`);
  }
});

test("disconnecting revokes at Google and forgets the token", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  const flow = await google.start({ capabilities: ["calRead"] });
  await callback(flow.url, { code: "c", state: new URL(flow.url).searchParams.get("state")! });
  assert.deepEqual(await google.disconnect("you@gmail.com"), { revoked: true });
  assert.equal(t.calls.at(-1)!.body!.get("token"), "refresh-1");
  assert.equal(await t.secrets.get("google:you@gmail.com"), undefined);
  assert.deepEqual(google.status().accounts, []);
});

test("over HTTP: status, connect, poll the flow; every change is a connection event", async () => {
  const t = setup();
  const home = openHome({ dataDir: t.dataDir, engine: { submit: () => Promise.reject(new Error("no engine")) }, modules: [todoModule] });
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, world: home.world, fetch: t.fakeFetch });
  const server: Server = createHttpServer(home, { port: 0, uiDir: "/nonexistent", google });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const status = (await (await fetch(`${base}/api/connections`)).json()) as ConnectionsResponse;
    assert.equal(status.google.client.configured, true);
    assert.equal((await post("/api/connections/google/connect", { capabilities: ["nope"] })).status, 400);

    const { flow } = (await (await post("/api/connections/google/connect", { capabilities: ["calRead"] })).json()) as { flow: { id: string; url: string } };
    assert.equal(((await (await fetch(`${base}/api/connections/flows/${flow.id}`)).json()) as ConnectFlow).status, "waiting");
    // The page the browser comes back to is in the user's language.
    updateSettings(home.world, { locale: "zh" });
    const back = await callback(flow.url, { code: "c", state: new URL(flow.url).searchParams.get("state")! });
    assert.match(await back.text(), /Zirma 连上了 Google/);
    assert.equal(((await (await fetch(`${base}/api/connections/flows/${flow.id}`)).json()) as ConnectFlow).status, "done");

    const check = await fetch(`${base}/api/connections/google/${encodeURIComponent("you@gmail.com")}/check`);
    assert.deepEqual(await check.json(), { calendar: 3 });
    assert.equal((await post(`/api/connections/google/${encodeURIComponent("you@gmail.com")}/disconnect`, {})).status, 200);
    assert.equal((await post(`/api/connections/google/${encodeURIComponent("nobody@gmail.com")}/disconnect`, {})).status, 404);

    const kinds = listEvents(home.world).events.filter((event) => event.kind.startsWith("connection.")).map((event) => [event.kind, event.subject, event.actor]);
    assert.deepEqual(kinds, [["connection.connected", "google:you@gmail.com", "user"], ["connection.disconnected", "google:you@gmail.com", "user"]]);
  } finally {
    server.close();
    google.close();
    home.close();
  }
});

test("Gmail star syncing is a separate, incremental grant and preserves read-only access", async () => {
  const t = setup();
  const google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, fetch: t.fakeFetch });
  try {
    t.grant(`openid ${SCOPE}gmail.readonly`);
    const read = await google.start({ capabilities: ["mailRead"] });
    assert.doesNotMatch(new URL(read.url).searchParams.get("scope")!, /gmail\.modify/);
    await callback(read.url, { code: "read", state: new URL(read.url).searchParams.get("state")! });
    const addStar = async () => {
      const flow = await google.start({ account: "you@gmail.com", capabilities: ["mailModify"] });
      const params = new URL(flow.url).searchParams;
      assert.match(params.get("scope")!, /gmail\.modify/);
      await callback(flow.url, { code: "modify", state: params.get("state")! });
      return google.flow(flow.id);
    };
    const denied = await addStar();
    assert.ok(denied?.status === "done");
    assert.deepEqual(denied.missing, ["mailModify"]);
    assert.deepEqual(google.status().accounts[0].capabilities, ["mailRead"]);
    t.grant(`openid ${SCOPE}gmail.modify`);
    await addStar();
    assert.deepEqual(google.status().accounts[0].capabilities, ["mailRead", "mailModify"]);
    google.disable("you@gmail.com", "mailModify");
    assert.deepEqual(google.status().accounts[0].capabilities, ["mailRead"]);
  } finally { google.close(); }
});


test("a Google session keeps its request deadline when a sync also supplies a shutdown signal", async (t) => {
  const fixture = setup();
  const connection = new GoogleConnections({ dataDir: fixture.dataDir, secrets: fixture.secrets, fetch: fixture.fakeFetch });
  t.mock.method(connection, "accessToken", async () => "fixture-token");
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  const request = t.mock.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    return new Response("{}");
  });
  const session = await googleService(connection, request as typeof fetch).session("sample@example.com");
  const caller = new AbortController();
  await session.get("https://example.test/messages", caller.signal);
  assert.equal(request.mock.calls.length, 1);
  caller.abort();
  await assert.rejects(session.get("https://example.test/messages", caller.signal), { code: "unavailable" });
  deadline.abort();
  const live = new AbortController().signal;
  await assert.rejects(session.get("https://example.test/messages", live), { code: "unavailable" });
  await assert.rejects(session.send("POST", "https://example.test/modify", {}, { signal: live }), { code: "unavailable" });
});

test("Google out of reach names the network's reason, not only \"fetch failed\"", async (t) => {
  const fixture = setup();
  const connection = new GoogleConnections({ dataDir: fixture.dataDir, secrets: fixture.secrets, fetch: fixture.fakeFetch });
  t.mock.method(connection, "accessToken", async () => "fixture-token");
  const offline = async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) }); };
  const session = await googleService(connection, offline as typeof fetch).session("sample@example.com");
  await assert.rejects(session.get("https://example.test/messages"), { code: "unavailable", message: "Google could not be reached: fetch failed (ENOTFOUND)" });
});

test("a newcomer's own Google client: a Desktop app client file is checked, kept privately, and used at once", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "zirma-google-client-"));
  const google = new GoogleConnections({ dataDir, secrets: fileStore(join(dataDir, "secrets.json")) });
  assert.equal(google.status().client.configured, false);
  assert.throws(() => google.saveClient({ web: { client_id: "x.apps.googleusercontent.com", client_secret: "s" } }), /Desktop app/);
  assert.throws(() => google.saveClient({ installed: { client_id: "not-google", client_secret: "s" } }), /not a Google OAuth client/);
  assert.throws(() => google.saveClient("nonsense"), /not a Google OAuth client/);
  assert.equal(google.status().client.configured, false);
  const status = google.saveClient({ installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "GOCSPX-x", redirect_uris: ["http://localhost"] } });
  assert.deepEqual(status.client, { configured: true, source: "file", offers: ALL, ai: false });
  const path = join(dataDir, "google-oauth-client.json");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "GOCSPX-x" } });
});

test("Google writes require a readable reply except for an empty deletion", async (t) => {
  const fixture = setup();
  const connection = new GoogleConnections({ dataDir: fixture.dataDir, secrets: fixture.secrets, fetch: fixture.fakeFetch });
  t.after(() => connection.close());
  t.mock.method(connection, "accessToken", async () => "fixture-token");
  const answers = [new Response('{"id":'), Response.json(null), new Response(null, { status: 204 }), new Response("busy", { status: 429 })];
  const session = await googleService(connection, async () => answers.shift()!).session("sample@example.com");
  const url = "https://example.test/messages";
  await assert.rejects(session.send("POST", url, {}), { code: "unavailable" });
  await assert.rejects(session.send("PATCH", url, {}), { code: "unavailable" });
  assert.deepEqual(await session.send("DELETE", url, undefined), { status: 204, body: {} });
  assert.equal((await session.send("POST", url, {})).status, 429);
});

test("a Google read answered with nothing (204) is an empty answer; one cut off, or not an object, is still an error", async (t) => {
  const fixture = setup();
  const connection = new GoogleConnections({ dataDir: fixture.dataDir, secrets: fixture.secrets, fetch: fixture.fakeFetch });
  t.after(() => connection.close());
  t.mock.method(connection, "accessToken", async () => "fixture-token");
  const answers = [new Response(null, { status: 204 }), new Response('{"messages":['), new Response(""), Response.json(null), Response.json([])];
  const session = await googleService(connection, async () => answers.shift()!).session("sample@example.com");
  const url = "https://example.test/messages";
  assert.deepEqual(await session.get(url), {});
  for (const what of ["cut off", "a 200 with no body", "null", "a list"]) {
    await assert.rejects(session.get(url), { code: "unavailable", message: "Google returned an incomplete response" }, what);
  }
  const nothing = await googleService(connection, async () => new Response(null, { status: 204 })).session("sample@example.com");
  for (const method of ["POST", "PATCH"] as const) await assert.rejects(nothing.send(method, url, {}), { code: "unavailable" }, `${method}: a change is not taken as made`);
});

test("a mailbox with nothing starred, important or unread comes in, though Gmail answers those questions with 204", async (t) => {
  const fixture = setup();
  const connection = new GoogleConnections({ dataDir: fixture.dataDir, secrets: fixture.secrets, fetch: fixture.fakeFetch });
  t.after(() => connection.close());
  t.mock.method(connection, "accessToken", async () => "fixture-token");
  t.mock.method(connection, "status", () => ({ client: { configured: true, source: "file", offers: ALL, ai: false }, accounts: [{ email: "new@example.com", capabilities: ["mailRead"], broken: false }] }));
  let inbox = ["m1"];
  const gmail = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/messages")) return Response.json({ id: "m1", threadId: "t1", labelIds: ["INBOX"], internalDate: String(Date.now()), payload: { headers: [{ name: "Subject", value: "Welcome" }] } });
    const found = /is:/.test(url.searchParams.get("q")!) ? [] : inbox;
    return found.length ? Response.json({ messages: found.map((id) => ({ id })) }) : new Response(null, { status: 204 });
  };
  const world = openWorld(":memory:", [...CORE_MIGRATIONS, ...mailModule.migrations]);
  t.after(() => world.close());
  const google = googleService(connection, gmail as typeof fetch);
  const page = () => mailModule.snapshot!(world) as MailSnapshot;
  assert.deepEqual(await syncMail(world, { google }), { retrySoon: false });
  assert.deepEqual([page().sources[0].error, page().messages.map((item) => item.subject)], [null, ["Welcome"]]);

  inbox = [];
  assert.deepEqual(await syncMail(world, { google }), { retrySoon: false }, "nor does an inbox with nothing at all fail");
  assert.equal(page().sources[0].error, null);
});

test("over HTTP: a client of the AI's own, its sign-in and its switch; disconnecting clears what was read and answered, and what the user does not keep", async () => {
  const t = setup(), forgotten: string[] = [], email = encodeURIComponent("you@gmail.com");
  const engine: EnginePort = {
    async submit(request) {
      const call = (name: string, params: Record<string, unknown>) => request.tools.find((tool) => tool.name === name)!.execute(params, new AbortController().signal, { provider: "anthropic", origin: "https://api.anthropic.com", access: "key" });
      if (/calendar/.test(request.goal)) await call("calendar_list", {});
      for (const title of /todos?: (.*)/.exec(request.goal)?.[1].split(", ") ?? []) await call("todo_add", { title });
      return { reply: "ok" };
    },
    async forget(threads) { forgotten.push(...threads); },
    models: async () => [
      { provider: "anthropic", id: "a", name: "A", reasoning: false, by: { provider: "anthropic", origin: "https://api.anthropic.com", access: "key" } },
      { provider: "other", id: "b", name: "B", reasoning: false },
      { provider: "openai-codex", id: "c", name: "C", reasoning: false, by: { provider: "openai-codex", origin: "https://chatgpt.com", access: "subscription" } },
    ],
  };
  const { calendarModule } = await import("@zirma/module-calendar");
  let google: GoogleConnections;
  const mcp = (async (_input: string | URL | Request, init?: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init?.body)) as { id: number; method: string; params?: { name?: string } };
    const answer = params?.name === "list_calendars" ? { calendars: [{ id: "you@gmail.com", summary: "You" }] } : { events: [] };
    return Response.json({ jsonrpc: "2.0", id, result: method === "server/discover" ? { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } } : { content: [], structuredContent: answer } });
  }) as typeof fetch;
  const home = openHome({
    dataDir: t.dataDir, engine, modules: [todoModule, calendarModule], guard: readersGuard(() => google),
    services: (listed) => ({ googleAi: googleAiService(google, runReader(home.world, !!listed), mcp) }),
  });
  google = new GoogleConnections({ dataDir: t.dataDir, secrets: t.secrets, world: home.world, fetch: t.fakeFetch });
  const server: Server = createHttpServer(home, { port: 0, uiDir: "/nonexistent", google });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown) => { const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() as Record<string, unknown> }; };
  const signIn = async (path: string, body: unknown) => {
    const { flow } = (await post(path, body)).body as { flow: { url: string } };
    await callback(flow.url, { code: "c", state: new URL(flow.url).searchParams.get("state")! });
    return new URL(flow.url).searchParams.get("client_id");
  };
  const connections = async () => ((await (await fetch(`${base}/api/connections`)).json()) as ConnectionsResponse).google;
  try {
    await signIn("/api/connections/google/connect", { capabilities: ["calRead"] });
    assert.equal((await post(`/api/connections/google/${email}/ai`, { on: true })).status, 409, "the pages' client is not one for an AI");
    assert.equal((await post("/api/connections/google/client", { client: JSON.parse(clientFile("mine-ai")), for: "ai" })).status, 200);
    assert.equal((await connections()).client.ai, true);
    assert.equal((await post(`/api/connections/google/${email}/ai`, {})).status, 400);
    assert.equal(await signIn(`/api/connections/google/${email}/ai`, { on: true }), "mine-ai.apps.googleusercontent.com");
    assert.deepEqual((await connections()).accounts[0].ai, { capabilities: ["calRead"] });
    assert.deepEqual((await post(`/api/connections/google/${email}/ai`, { on: false })).body, { account: (await connections()).accounts[0], stayed: [] });
    assert.equal((await connections()).accounts[0].ai, undefined);
    await signIn(`/api/connections/google/${email}/ai`, { on: true });
    const listed = async () => ((await (await fetch(`${base}/api/models`)).json()) as { models: Array<{ listed?: boolean }> }).models.map((model) => model.listed);
    assert.deepEqual(await listed(), [true, false, false]);
    for (const body of [{ provider: "openai-codex" }, { off: true }, { provider: "other", off: true }]) assert.ok((await post("/api/connections/google/training", body)).status >= 400);
    assert.equal((await post("/api/connections/google/training", { provider: "openai-codex", off: true })).status, 200);
    assert.deepEqual([await listed(), (await connections()).accounts[0].ai], [[true, false, true], { capabilities: ["calRead"] }]);
    await post("/api/connections/google/training", { provider: "openai-codex", off: false });
    assert.deepEqual(await listed(), [true, false, false]);

    const ask = async (requestId: string, goal: string) => { const { body } = await post("/api/runs", { requestId, goal }); await home.idle(); return (body.run as { conversationId: string }).conversationId; };
    const kept = async () => await (await fetch(`${base}/api/connections/google/${email}/kept`)).json() as GoogleKept;
    /** The rest is done after the answer: when it is, the account is no longer one something read of is kept of. */
    const done = async () => { while (accountsRead(home.world).length) await new Promise((resolve) => setTimeout(resolve, 20)); };
    const replies = () => listEvents(home.world, { limit: 500 }).events.flatMap((event) => (event.kind === "run.completed" ? [getRun(home.world, event.runId!).run.outcome!.reply] : []));
    const todos = () => listTodos(home.world).map((todo) => todo.title);
    const first = await ask("r1", "my calendar, and todos: Pack, Call them"), other = await ask("r2", "hello");
    assert.deepEqual((await kept()).chats, 1);
    const [pack, call] = (await kept()).wrote;
    assert.deepEqual([pack.title, call.title], ["Pack", "Call them"]);

    for (const take of ["todo", [1]]) assert.equal((await post(`/api/connections/google/${email}/ai`, { on: false, take })).status, 400);
    assert.deepEqual((await post(`/api/connections/google/${email}/ai`, { on: false, take: [pack.ref] })).body, { account: (await connections()).accounts[0], stayed: [] });
    await done();
    assert.deepEqual([replies(), todos(), forgotten.splice(0)], [[undefined, "ok"], ["Call them"], [first]], "the AI shut out: what it answered goes, and the todo not kept");
    assert.deepEqual(await kept(), { chats: 0, wrote: [] }, "what was kept is not asked about again");

    await signIn(`/api/connections/google/${email}/ai`, { on: true });
    const second = await ask("r3", "my calendar again");
    assert.deepEqual((await post(`/api/connections/google/${email}/disconnect`, {})).body, { revoked: true, stayed: [] } satisfies GoogleDisconnected);
    await done();
    assert.deepEqual([replies(), forgotten.splice(0)], [[undefined, "ok", undefined], [second]]);
    assert.deepEqual(listConversations(home.world).map((one) => one.id).sort(), [first, other, second].sort(), "the conversations stay, with what the user said");
    assert.equal((await post(`/api/connections/google/${email}/disconnect`, {})).status, 404);
  } finally {
    server.close(); server.closeAllConnections();
    google.close();
    home.close();
  }
});
