/** One press of send goes one way, and another only when the home node plainly did not take it: the table in
 * docs/design/send-once.md §3.2, a test per row. Each row says how many requests went out, where to, and that every
 * one of them carried the send's id. Then §3.5: sent again unchanged after the node could not be reached, it is the
 * same request. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Run } from "@zirma/protocol";
import type { Transport } from "../src/api.ts";

// api.ts names this window when it is first read; a test has none.
(globalThis as { window?: unknown }).window ??= {};
const { ApiError, createClient } = await import("../src/api.ts");
const { deliver, resending, unsentOf } = await import("../src/conversation/deliver.ts");

interface Sent { path: string; body: Record<string, unknown> }
function node(answers: Array<Response | Error>): { api: ReturnType<typeof createClient>; sent: Sent[] } {
  const sent: Sent[] = [];
  const transport: Transport = {
    async fetch(path, init) {
      sent.push({ path, body: JSON.parse(init!.body as string) });
      const next = answers.shift();
      if (!next) throw new Error(`an answer was not expected for ${path}`);
      if (next instanceof Error) throw next;
      return next;
    },
    events: () => { throw new Error("no stream in this test"); },
  };
  return { api: createClient(transport), sent };
}

const ID = "press-1";
const asking = { id: "r1", conversationId: "c1", request: { id: "q1" } } as Run;
const working = { id: "r1", conversationId: "c1" } as Run;
const taken = () => Response.json({ id: "r1", state: "running" });
const added = () => Response.json({ delivered: true });
const started = (conversationId = "c1") => Response.json({ run: { id: "r2", conversationId }, replayed: false }, { status: 202 });
const refuses = (status: number, code: string) => Response.json({ error: "no", code }, { status });
const ANSWER = "/api/runs/r1/respond", STEER = "/api/runs/r1/steer", TURN = "/api/runs";
/** The addresses asked, in order, after checking that each request carried the send's id. */
const paths = (sent: Sent[]) => sent.map(({ path, body }) => {
  assert.equal(path === ANSWER ? body.commandId : body.requestId, ID, `${path} carries the send's id`);
  return path;
});
/** What the client meets when the home node cannot be reached: it asks three times before giving up. */
const offline = () => [new TypeError("offline"), new TypeError("offline"), new TypeError("offline")];
const caught = (failing: Promise<unknown>) => failing.then(() => assert.fail("it was to fail"), (error: unknown) => error);
const failure = (status: number, code?: string) => (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

test("an answer that is taken is done", async () => {
  const { api, sent } = node([taken()]);
  assert.deepEqual(await deliver(api, { id: ID, text: "Monday", conversation: "c1", into: { answer: asking } }), { as: "answer", run: "r1" });
  assert.deepEqual(paths(sent), [ANSWER]);
  assert.deepEqual(sent[0].body, { requestId: "q1", answer: "Monday", commandId: ID });
});

test("an answer to a turn that stopped waiting, or asks something else by now, starts the next turn under the same id", async () => {
  for (const code of ["state", "conflict"]) {
    const { api, sent } = node([refuses(409, code), started()]);
    const done = await deliver(api, { id: ID, text: "Monday", conversation: "c1", context: { view: "core.chat" }, into: { answer: asking } });
    assert.deepEqual(done, { as: "turn", run: { id: "r2", conversationId: "c1" } }, code);
    assert.deepEqual(paths(sent), [ANSWER, TURN], code);
    assert.deepEqual(sent[1].body, { requestId: ID, goal: "Monday", conversationId: "c1", context: { view: "core.chat" } });
  }
});

test("words that joined the turn at work are done", async () => {
  const { api, sent } = node([added()]);
  assert.deepEqual(await deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } }), { as: "added", run: "r1" });
  assert.deepEqual(paths(sent), [STEER]);
  assert.deepEqual(sent[0].body, { requestId: ID, text: "Shorter" });
});

test("words for a turn that just finished start the next turn under the same id", async () => {
  const { api, sent } = node([refuses(409, "not_running"), started()]);
  const done = await deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } });
  assert.equal(done.as, "turn");
  assert.deepEqual(paths(sent), [STEER, TURN]);
  assert.deepEqual(sent[1].body, { requestId: ID, goal: "Shorter", conversationId: "c1" });
});

test("words that may have reached the turn are not sent another way", async () => {
  const { api, sent } = node([refuses(503, "delivery_unknown")]);
  await assert.rejects(deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } }), failure(503, "delivery_unknown"));
  assert.deepEqual(paths(sent), [STEER]);
});

test("added words go on only when the turn is not working: any other refusal stops", async () => {
  for (const [status, code] of [[409, "conflict"], [409, "state"], [403, "needs_dev"], [500, "internal"]] as const) {
    const { api, sent } = node([refuses(status, code)]);
    await assert.rejects(deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } }), failure(status, code));
    assert.deepEqual(paths(sent), [STEER], code);
  }
});

test("an answer goes on only when the turn does not take it: any other refusal stops", async () => {
  for (const [status, code] of [[404, "missing"], [403, "needs_dev"], [400, "invalid"]] as const) {
    const { api, sent } = node([refuses(status, code)]);
    await assert.rejects(deliver(api, { id: ID, text: "Monday", conversation: "c1", into: { answer: asking } }), failure(status, code));
    assert.deepEqual(paths(sent), [ANSWER], code);
  }
});

test("a turn for a conversation that is gone starts a new one, when the caller said it may", async () => {
  const { api, sent } = node([refuses(404, "missing"), started("c2")]);
  const { run } = await deliver(api, { id: ID, text: "What is on today?", conversation: "c1", context: { view: "today", spoken: true }, orNew: true });
  assert.equal(run.conversationId, "c2");
  assert.deepEqual(paths(sent), [TURN, TURN]);
  assert.deepEqual(sent[0].body, { requestId: ID, goal: "What is on today?", conversationId: "c1", context: { view: "today", spoken: true } });
  assert.deepEqual(sent[1].body, { requestId: ID, goal: "What is on today?", context: { view: "today", spoken: true } });
});

test("a turn is not moved to a new conversation unasked, nor for any refusal but a conversation that is gone", async () => {
  const unasked = node([refuses(404, "missing")]);
  await assert.rejects(deliver(unasked.api, { id: ID, text: "Hello", conversation: "c1" }), failure(404, "missing"));
  assert.deepEqual(paths(unasked.sent), [TURN]);
  for (const [status, code] of [[409, "session_closed"], [409, "conflict"], [400, "invalid"], [500, "internal"]] as const) {
    const { api, sent } = node([refuses(status, code)]);
    await assert.rejects(deliver(api, { id: ID, text: "Hello", conversation: "c1", orNew: true }), failure(status, code));
    assert.deepEqual(paths(sent), [TURN], code);
  }
});

test("a turn carries its files and what was picked for it", async () => {
  const { api, sent } = node([started("c9")]);
  await deliver(api, { id: ID, text: "Read this", files: ["f1"], tuning: { model: "m", thinking: "high" } });
  assert.deepEqual(sent[0].body, { requestId: ID, goal: "Read this", attachments: ["f1"], model: "m", thinking: "high" });
});

test("a home node that cannot be reached is asked the same thing again, and never another", async () => {
  for (const [into, path] of [[{ answer: asking }, ANSWER], [{ working }, STEER], [undefined, TURN]] as const) {
    const { api, sent } = node(offline());
    await assert.rejects(deliver(api, { id: ID, text: "Monday", conversation: "c1", into, orNew: true }), failure(0));
    assert.deepEqual(paths(sent), [path, path, path]);
    assert.deepEqual(sent[1].body, sent[0].body);
    assert.deepEqual(sent[2].body, sent[0].body);
  }
});

test("an answer that is not whole stops the send where it is", async () => {
  const cases = [
    [{ answer: asking }, [new Response("", { status: 200 })], [ANSWER]],
    [{ working }, [Response.json({ delivered: false })], [STEER]],
    [undefined, [Response.json({ run: { conversationId: "c1" } })], [TURN]],
    // The words left the first way with a plain no, and the turn's own answer came back broken.
    [{ working }, [refuses(409, "not_running"), Response.json({})], [STEER, TURN]],
  ] as const;
  for (const [into, answers, asked] of cases) {
    const { api, sent } = node([...answers]);
    await assert.rejects(deliver(api, { id: ID, text: "Monday", conversation: "c1", into, orNew: true }), failure(502, "incomplete"));
    assert.deepEqual(paths(sent), asked);
  }
});

test("words that left a turn for the next message still find a new conversation when theirs is gone", async () => {
  const { api, sent } = node([refuses(409, "not_running"), refuses(404, "missing"), started("c2")]);
  const done = await deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working }, orNew: true });
  assert.deepEqual(done, { as: "turn", run: { id: "r2", conversationId: "c2" } });
  assert.deepEqual(paths(sent), [STEER, TURN, TURN]);
});

test("a send the home node could not be reached for goes out again as the very same request", async () => {
  const cases = [
    [{ answer: asking }, [], taken(), ANSWER, "answer"],
    [{ working }, [], added(), STEER, "added"],
    [undefined, [], started(), TURN, "turn"],
    // The words had left the turn for the next message when the node went away: they do not ask the turn again.
    [{ working }, [refuses(409, "not_running")], started(), TURN, "turn"],
    [{ answer: asking }, [refuses(409, "state")], started(), TURN, "turn"],
    // Nor the conversation that is gone.
    [undefined, [refuses(404, "missing")], started("c2"), TURN, "new"],
  ] as const;
  for (const [into, before, then, path, step] of cases) {
    const { api, sent } = node([...before, ...offline(), then]);
    const send = { id: ID, text: "Monday", conversation: "c1", context: { view: "core.chat" }, into, orNew: true };
    const left = unsentOf(await caught(deliver(api, send)));
    assert.deepEqual(left, { send, step }, step);
    const failed = sent.at(-1)!;
    const done = await deliver(api, left!.send, left!.step);
    assert.equal(done.as, step === "answer" ? "answer" : step === "added" ? "added" : "turn");
    assert.equal(sent.length, before.length + 4, "one more request, and no other");
    assert.deepEqual(sent.at(-1), failed, "word for word what was asked before");
    assert.equal(sent.at(-1)!.path, path);
    if (step === "new") assert.equal("conversationId" in sent.at(-1)!.body, false);
    paths(sent);
  }
});

test("a send handed back goes on by the same rule: a turn that finished meanwhile gets the words as its next message", async () => {
  const { api, sent } = node([...offline(), refuses(409, "not_running"), started()]);
  const left = unsentOf(await caught(deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } })))!;
  assert.equal((await deliver(api, left.send, left.step)).as, "turn");
  assert.deepEqual(paths(sent), [STEER, STEER, STEER, STEER, TURN]);
});

test("only a home node that could not be reached hands a send back", async () => {
  for (const answer of [refuses(503, "delivery_unknown"), refuses(409, "conflict"), refuses(500, "internal"), Response.json({ delivered: false })]) {
    const { api } = node([answer]);
    assert.equal(unsentOf(await caught(deliver(api, { id: ID, text: "Shorter", conversation: "c1", into: { working } }))), undefined);
  }
  assert.equal(unsentOf(new Error("another failure")), undefined);
  assert.equal(unsentOf(undefined), undefined);
});

test("sent again with the box unchanged it is the same send; with a word changed it is a new one", async () => {
  let made = 0;
  const fresh = (text: string) => () => ({ id: `press-${++made}`, text, conversation: "c1" });
  const { api, sent } = node([...offline(), started(), ...offline(), started(), started()]);
  const box = resending();
  const ids = () => sent.map(({ body }) => body.requestId);

  assert.equal(box.pending(["c1", "Hello"]), null);
  await caught(box.deliver(api, ["c1", "Hello"], fresh("Hello")));
  assert.equal(box.pending(["c1", "Hello"])?.step, "turn");
  // Pressed again without touching the box: the request that failed, not a new one.
  await box.deliver(api, ["c1", "Hello"], fresh("Hello"));
  assert.deepEqual(ids(), ["press-1", "press-1", "press-1", "press-1"]);
  assert.deepEqual(sent[3], sent[0]);
  assert.equal(made, 1);
  assert.equal(box.pending(["c1", "Hello"]), null, "once it went, the same words again are a message of their own");

  await caught(box.deliver(api, ["c1", "Hello"], fresh("Hello")));
  assert.equal(box.pending(["c1", "Hello!"]), null);
  assert.equal(box.pending(["c2", "Hello"]), null, "another conversation is another message");
  // A word changed: a new send, and the one that failed is let go of.
  await box.deliver(api, ["c1", "Hello!"], fresh("Hello!"));
  assert.deepEqual(ids().slice(4), ["press-2", "press-2", "press-2", "press-3"]);
  assert.equal(sent.at(-1)!.body.goal, "Hello!");
  await box.deliver(api, ["c1", "Hello"], fresh("Hello"));
  assert.equal(sent.at(-1)!.body.requestId, "press-4");
});

test("a failure the home node gave is not kept for the next press", async () => {
  let made = 0;
  const fresh = () => ({ id: `press-${++made}`, text: "Shorter", conversation: "c1", into: { working } });
  const { api, sent } = node([refuses(503, "delivery_unknown"), added()]);
  const box = resending();
  await caught(box.deliver(api, ["c1", "Shorter"], fresh));
  assert.equal(box.pending(["c1", "Shorter"]), null);
  await box.deliver(api, ["c1", "Shorter"], fresh);
  assert.deepEqual(sent.map(({ body }) => body.requestId), ["press-1", "press-2"]);
});
