/** Which AI service a turn's words go to, as the core is told (src/service.ts), and that a conversation kept to some
 * services is sent to no other: the real worker with a stand-in provider. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CORE_MIGRATIONS, createRunDrain, getRun, noteAccountRead, openWorld, submitRun, type AiService, type RunTool } from "@zirma/core";
import { createPiEngine } from "../src/index.ts";
import { askDiscreetly, discreetPayload, serviceOf } from "../src/service.ts";

const runtime = (auth: { apiKey?: string; baseUrl?: string; headers?: Record<string, string> }, oauth = false) => ({ getAuth: async () => ({ auth }), isUsingOAuth: () => oauth }) as unknown as Parameters<typeof serviceOf>[0];

/** What OpenRouter says it can run without anyone keeping the words. */
const KEPT_NOWHERE = { data: [{ model_id: "fast" }, { model_id: "a/b" }] };

test("a service is told by the address asked, and a subscription from a key", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => { asked.push(url); return Response.json(KEPT_NOWHERE); });
  const claude = { id: "opus", provider: "anthropic", baseUrl: "https://api.anthropic.com" };
  assert.deepEqual(await serviceOf(runtime({ apiKey: "sk-ant-api03-x" }), claude), { provider: "anthropic", origin: "https://api.anthropic.com", access: "key" });
  assert.equal((await serviceOf(runtime({ apiKey: "sk-ant-oat01-x" }), claude)).access, "subscription");
  assert.equal((await serviceOf(runtime({ apiKey: "x" }, true), claude)).access, "subscription");
  assert.equal((await serviceOf(runtime({ apiKey: "x", baseUrl: "https://proxy.example/v1" }), claude)).origin, "https://proxy.example");
  assert.equal((await serviceOf(runtime({ apiKey: "x" }), { ...claude, baseUrl: "" })).origin, "");
  const router = { id: "a/b", provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };
  assert.equal((await serviceOf(runtime({ apiKey: "x" }), router)).denies, undefined);
  assert.equal((await serviceOf(runtime({ apiKey: "x" }), router, true)).denies, true);
  // One it runs only where the words are kept is asked as ever, and counts as no one to tell.
  assert.equal((await serviceOf(runtime({ apiKey: "x" }), { ...router, id: "a/free" }, true)).denies, undefined);
  assert.deepEqual(asked, ["https://openrouter.ai/api/v1/endpoints/zdr"]);
  assert.equal((await serviceOf(runtime({ apiKey: "x" }), claude, true)).denies, undefined);
  // Sent there by its key's address, its requests would not ask for it: not said to.
  assert.equal((await serviceOf(runtime({ apiKey: "x", baseUrl: router.baseUrl }), claude, true)).denies, undefined);
});

test("a service that passes requests on is asked to pass them to no one who keeps them, and no other request is touched", async () => {
  const body = { model: "m", provider: { order: ["a"], data_collection: "allow" } };
  assert.deepEqual(discreetPayload(body, { baseUrl: "https://openrouter.ai/api/v1" }), { model: "m", provider: { order: ["a"], data_collection: "deny", zdr: true } });
  assert.deepEqual(discreetPayload({ model: "m" }, { baseUrl: "https://openrouter.ai/api/v1" }), { model: "m", provider: { data_collection: "deny", zdr: true } });
  assert.equal(discreetPayload(body, { baseUrl: "https://api.openai.com/v1" }), body);
  // Said of every request of a session, those that come with no `onPayload` of their own too.
  const sent: unknown[] = [], model = { baseUrl: "https://openrouter.ai/api/v1" };
  const session = { streamSimple: async (_model: unknown, _context: unknown, options?: { onPayload?(payload: unknown, model: unknown): unknown }) => { sent.push(await options?.onPayload?.({ n: 1 }, model)); } };
  let on = true;
  askDiscreetly(session as unknown as Parameters<typeof askDiscreetly>[0], () => on);
  await session.streamSimple(model, {});
  await session.streamSimple(model, {}, { onPayload: async () => ({ n: 2 }) });
  on = false;
  await session.streamSimple(model, {}, { onPayload: () => undefined });
  const provider = { data_collection: "deny", zdr: true };
  assert.deepEqual(sent, [{ n: 1, provider }, { n: 2, provider }, undefined]);
});

test("a tool hears which service its answer is for, and a conversation kept to others is never sent to it", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "zirma-service-")), agentDir = join(base, "agent");
  mkdirSync(agentDir);
  let asked = 0;
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    asked++;
    const answered = (JSON.parse(body) as { messages: Array<{ role: string }> }).messages.at(-1)!.role === "tool";
    const delta = answered ? { role: "assistant", content: "Done." } : { role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "calendar_list", arguments: "{}" } }] };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [{ index: 0, delta, finish_reason: null }, { index: 0, delta: {}, finish_reason: answered ? "stop" : "tool_calls" }]) res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fast", choices: [choice] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { fixture: { baseUrl: `${origin}/v1`, api: "openai-completions", apiKey: "fixture", models: [{ id: "fast", input: ["text"] }] } } }));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "fast", retry: { enabled: false } }));
  const secrets = process.env.ZIRMA_SECRETS;
  process.env.ZIRMA_SECRETS = "file";
  const engine = createPiEngine({ cwd: join(base, "engine"), agentDir, config: base }), world = openWorld(":memory:", CORE_MIGRATIONS);
  t.after(async () => {
    await engine.close();
    provider.close(); provider.closeAllConnections();
    if (secrets === undefined) delete process.env.ZIRMA_SECRETS; else process.env.ZIRMA_SECRETS = secrets;
  });

  const here: AiService = { provider: "fixture", origin, access: "key" }, listed: boolean[] = [];
  const read: RunTool = { name: "calendar_list", label: "Calendar", description: "", parameters: { type: "object", properties: {} }, execute: (_params, _signal, context) => { listed.push(context?.listed === true); noteAccountRead(world, "me@example.com", true); return "Dentist at ten."; } };
  const run = async (requestId: string, readers: AiService[], conversationId?: string) => {
    const drain = createRunDrain(world, engine, { owner: "service-test", profiles: { assistant: { instructions: "", tools: [read] } }, guard: { readers, on: () => false } });
    const { run: queued } = submitRun(world, { requestId, goal: "What is on today?", profile: "assistant", ...(conversationId ? { conversationId } : {}) });
    await drain.kick();
    return getRun(world, queued.id).run;
  };
  const first = await run("r1", [here]);
  assert.deepEqual([first.state, listed, asked], ["completed", [true], 2]);
  // The same model is not on the list any more: nothing is sent to it.
  const second = await run("r2", [{ ...here, origin: "https://api.example.com" }], first.conversationId);
  assert.deepEqual([second.state, second.outcome?.error, asked], ["failed", "unlisted_service", 2]);
  assert.equal((await run("r3", [here], first.conversationId)).state, "completed");
  await assert.rejects(engine.title!({ goal: "a", reply: "b", model: null, ask: { system: "s", user: "u" }, only: [] }), /may not be given this conversation/);
});

test("what goes to OpenRouter from the worker asks for no one who keeps it, once an account is let in", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "zirma-openrouter-")), agentDir = join(base, "agent");
  mkdirSync(agentDir);
  const sent: Array<{ url: string; provider?: unknown }> = [];
  let tokens = 10;
  const stand = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (String(req.headers["x-asked"]).endsWith("/endpoints/zdr")) return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(KEPT_NOWHERE));
    sent.push({ url: String(req.headers["x-asked"]), provider: (JSON.parse(body) as { provider?: unknown }).provider });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [{ index: 0, delta: { role: "assistant", content: "Free." }, finish_reason: null }, { index: 0, delta: {}, finish_reason: "stop" }]) res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fast", choices: [choice], usage: { prompt_tokens: tokens, completion_tokens: 1, total_tokens: tokens + 1 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => stand.listen(0, "127.0.0.1", resolve));
  // The worker asks the real address; only its fetch is turned to the stand-in, which hears where it was going.
  const turned = `const real = globalThis.fetch; globalThis.fetch = (input, init) => { const asked = new Request(input, init); if (new URL(asked.url).host !== "openrouter.ai") return real(asked); const headers = new Headers(asked.headers); headers.set("x-asked", asked.url); return asked.text().then((body) => real("http://127.0.0.1:${(stand.address() as AddressInfo).port}/", { method: "POST", headers, body })); };`;
  const env = { NODE_OPTIONS: process.env.NODE_OPTIONS, ZIRMA_SECRETS: process.env.ZIRMA_SECRETS };
  process.env.NODE_OPTIONS = `--import data:text/javascript,${encodeURIComponent(turned)}`;
  process.env.ZIRMA_SECRETS = "file";
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { openrouter: { baseUrl: "https://openrouter.ai/api/v1", api: "openai-completions", apiKey: "fixture", models: [{ id: "fast", input: ["text"] }, { id: "free", input: ["text"] }] } } }));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "openrouter", defaultModel: "fast", retry: { enabled: false }, compaction: { enabled: true, keepRecentTokens: 1 } }));
  const engine = createPiEngine({ cwd: join(base, "engine"), agentDir, config: base }), world = openWorld(":memory:", CORE_MIGRATIONS);
  t.after(async () => {
    await engine.close();
    stand.close(); stand.closeAllConnections();
    for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  const reader: AiService = { provider: "openrouter", origin: "https://openrouter.ai", access: "key", denies: true };
  let on = false;
  const run = async (requestId: string, more: { conversationId?: string; model?: string } = {}) => {
    const drain = createRunDrain(world, engine, { owner: "openrouter-test", profiles: { assistant: { instructions: "", tools: [] } }, guard: { readers: [reader], on: () => on } });
    const { run: queued } = submitRun(world, { requestId, goal: "Am I free on Thursday?", profile: "assistant", ...(more.conversationId ? { conversationId: more.conversationId } : {}) });
    if (more.model) world.db.prepare("UPDATE core_conversations SET model = ? WHERE id = ?").run(more.model, queued.conversationId);
    await drain.kick();
    return getRun(world, queued.id).run;
  };
  const before = await run("r1");
  assert.deepEqual([before.state, before.outcome?.error], ["completed", undefined]);
  on = true;
  assert.equal((await run("r2")).state, "completed");
  const at = "https://openrouter.ai/api/v1/chat/completions";
  const kept = { url: at, provider: { data_collection: "deny", zdr: true } };
  assert.deepEqual(sent, [{ url: at, provider: undefined }, kept]);
  // A conversation's title is asked for the same way.
  await engine.title!({ goal: "a", reply: "b", model: null, ask: { system: "s", user: "u" }, only: [reader], discreet: true });
  assert.deepEqual(sent.splice(0).slice(2), [kept]);
  // One that OpenRouter runs only where the words are kept can be used all the same; it is told of no account.
  assert.equal((await run("r3", { model: "openrouter/free" })).state, "completed");
  assert.deepEqual(sent.splice(0), [{ url: at, provider: undefined }]);
  // A conversation that grew too long is summed up by a request of its own, which asks for it too.
  tokens = 200_000;
  const long = await run("r4");
  await run("r5", { conversationId: long.conversationId });
  assert.ok(sent.length > 2, `a summary was asked for: ${sent.length}`);
  assert.deepEqual(sent, sent.map(() => kept));
});
