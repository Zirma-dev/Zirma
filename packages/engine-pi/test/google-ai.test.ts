/** Google's MCP servers as Zirma's AI calls them (google-ai.ts), against one that answers as Google's did on 2027-01-01. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GoogleAiAsks, GoogleAiError, withGoogleAi } from "../src/index.ts";

type Rpc = { id?: number; method: string; params?: { name?: string; arguments?: unknown; inputResponses?: Record<string, { action?: string; content?: unknown }>; _meta?: Record<string, unknown> } };
const QUESTION = {
  message: "Create “Dinner” and invite guest@example.com?",
  requestedSchema: { type: "object", properties: { approval_choice: { type: "string", enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"] } }, required: ["approval_choice"] },
};
/** `answers`: what each call of a tool is answered, in order; `asks`: what Google wants to know first. */
function server(answers: Array<Record<string, unknown> | Response>, asks?: unknown) {
  const seen: Array<{ url: string; auth: string | null; rpc: Rpc }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers), rpc = JSON.parse(String(init?.body)) as Rpc;
    seen.push({ url: String(input), auth: headers.get("Authorization"), rpc });
    const result = (value: unknown) => Response.json({ jsonrpc: "2.0", id: rpc.id, result: value });
    if (rpc.method === "server/discover") return result({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
    if (rpc.method !== "tools/call") return Response.json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: `no ${rpc.method}` } });
    if (asks && !rpc.params?.inputResponses) return result({ resultType: "input_required", requestState: "s1", inputRequests: { q: { method: "elicitation/create", params: asks } } });
    const answer = answers.shift()!;
    return answer instanceof Response ? answer : result(answer);
  }) as typeof fetch;
  return { fetchImpl, seen, calls: () => seen.filter((one) => one.rpc.method === "tools/call") };
}
const ok = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });
const call = (fetchImpl: typeof fetch, said?: { message: string; choice: string }) =>
  withGoogleAi({ server: "calendar", token: "ai-token", fetch: fetchImpl }, (calls) => calls.call("create_event", { summary: "Dinner" }, said));

test("a tool is called at Google's own server with the AI's token, as the revision that can be asked questions", async () => {
  const google = server([ok({ id: "e1" })]);
  assert.deepEqual(await call(google.fetchImpl), { id: "e1" });
  const [{ url, auth, rpc }] = google.calls();
  assert.deepEqual([url, auth], ["https://calendarmcp.googleapis.com/mcp/v1", "Bearer ai-token"]);
  assert.deepEqual([rpc.params!.name, rpc.params!.arguments], ["create_event", { summary: "Dinner" }]);
  const meta = rpc.params!._meta!;
  assert.equal(meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
  assert.ok((meta["io.modelcontextprotocol/clientCapabilities"] as { elicitation?: unknown }).elicitation);
});

test("a question of Google's calls the change off and comes back as it was asked; the user's answer is given when it is asked again", async () => {
  const google = server([{ isError: true, content: [{ type: "text", text: "Action canceled by the user" }] }], QUESTION);
  await assert.rejects(call(google.fetchImpl), (error) => {
    assert.ok(error instanceof GoogleAiAsks);
    assert.deepEqual(error.question, { message: QUESTION.message, choices: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"] });
    return true;
  });
  assert.equal(google.calls().at(-1)!.rpc.params!.inputResponses!.q.action, "cancel");

  const again = server([ok({ id: "e1" })], QUESTION);
  assert.deepEqual(await call(again.fetchImpl, { message: QUESTION.message, choice: "ALLOW_ONCE" }), { id: "e1" });
  assert.deepEqual(again.calls().at(-1)!.rpc.params!.inputResponses!.q, { action: "accept", content: { approval_choice: "ALLOW_ONCE" } });
});

test("an answer is for the question it was given to: another one, or a choice it does not have, is asked of the user", async () => {
  for (const said of [{ message: "Create “Lunch”?", choice: "ALLOW_ONCE" }, { message: QUESTION.message, choice: "ALLOW_EVERYTHING" }]) {
    const google = server([{ isError: true, content: [] }], QUESTION);
    await assert.rejects(call(google.fetchImpl, said), GoogleAiAsks);
    assert.equal(google.calls().at(-1)!.rpc.params!.inputResponses!.q.action, "cancel");
  }
});

test("a question Zirma has no way to show is not answered, and nothing is changed", async () => {
  const two = { message: "Sure?", requestedSchema: { type: "object", properties: { a: { type: "string", enum: ["yes"] }, note: { type: "string" } } } };
  const google = server([{ isError: true, content: [] }], two);
  await assert.rejects(call(google.fetchImpl), { name: "GoogleAiError", status: 400, message: "Google asked something Zirma cannot show" });
});

test("a refusal keeps Google's own words and its status; an answer with nothing in it is no answer", async () => {
  const refused = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json" } });
  await assert.rejects(call(server([refused(403, "Insufficient authentication scopes")]).fetchImpl), (error) => {
    assert.ok(error instanceof GoogleAiError);
    assert.equal(error.status, 403);
    assert.match(error.message, /Insufficient authentication scopes/);
    return true;
  });
  await assert.rejects(call(server([{ isError: true, content: [{ type: "text", text: "Event not found" }] }]).fetchImpl), { name: "GoogleAiError", status: 400, message: "Event not found" });
  await assert.rejects(call(server([{ content: [{ type: "text", text: "done" }] }]).fetchImpl), { name: "GoogleAiError", message: "Google returned an incomplete response" });
  const offline = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  await assert.rejects(call(offline), (error) => error instanceof GoogleAiError && error.status === undefined && /could not be reached/.test(error.message));
});
