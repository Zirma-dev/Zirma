import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CORE_MIGRATIONS, listEvents, openWorld, updateSettings } from "@zirma/core";
import { mailModule, syncMail, type MailSnapshot } from "@zirma/module-mail";
import { todoModule } from "@zirma/module-todo";
import type { ConnectFlow, ConnectionsResponse, GoogleCapability } from "@zirma/protocol";
import { createHttpServer, openHome } from "../src/index.ts";
import { googleService } from "../src/google-service.ts";
import { GoogleConnections } from "../src/google.ts";
import { fileStore } from "../src/secrets.ts";

const SCOPE = "https://www.googleapis.com/auth/";
const CAL_LIST = `${SCOPE}calendar.calendarlist.readonly`;
const CAL_READ = `${CAL_LIST} ${SCOPE}calendar.events.readonly`;

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "alfred-google-"));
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
  assert.deepEqual(google.status(), { client: { configured: true, source: "file" }, accounts: [] });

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
  const dataDir = mkdtempSync(join(tmpdir(), "alfred-google-client-"));
  const google = new GoogleConnections({ dataDir, secrets: fileStore(join(dataDir, "secrets.json")) });
  assert.equal(google.status().client.configured, false);
  assert.throws(() => google.saveClient({ web: { client_id: "x.apps.googleusercontent.com", client_secret: "s" } }), /Desktop app/);
  assert.throws(() => google.saveClient({ installed: { client_id: "not-google", client_secret: "s" } }), /not a Google OAuth client/);
  assert.throws(() => google.saveClient("nonsense"), /not a Google OAuth client/);
  assert.equal(google.status().client.configured, false);
  const status = google.saveClient({ installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "GOCSPX-x", redirect_uris: ["http://localhost"] } });
  assert.deepEqual(status.client, { configured: true, source: "file" });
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
  t.mock.method(connection, "status", () => ({ client: { configured: true, source: "file" }, accounts: [{ email: "new@example.com", capabilities: ["mailRead"], broken: false }] }));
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
