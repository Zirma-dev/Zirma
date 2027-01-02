import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptProposal, answerOutbound, askOutbound, claimOutbound, CORE_MIGRATIONS, enqueueOutbound, finishOutbound, interruptOutbound, listNotices, listOutbound,
  OUTBOUND_MAX_ATTEMPTS, openProposal, openWorld, outboundReady, retryOutbound, type World,
} from "../src/index.ts";

const world = (): World => openWorld(":memory:", CORE_MIGRATIONS);
const outboundNotices = (w: World) => listNotices(w).filter((notice) => notice.kind === "outbound").map((notice) => notice.payload);

test("a change accepted in a proposal is recorded with it, then claimed, delivered, and told", () => {
  const w = world();
  const proposal = openProposal(w, { title: "Hold time?", summary: "", steps: [{ op: "calendar.add", input: {}, preview: "Add “Focus” to Me" }] });
  acceptProposal(w, proposal.id, () => { enqueueOutbound(w, { module: "calendar", action: "add", payload: { title: "Focus" }, preview: "Add “Focus” to Me", idempotent: true }); });
  const [queued] = listOutbound(w);
  assert.deepEqual([queued.state, queued.proposalId, queued.attempts], ["queued", proposal.id, 0]);
  assert.deepEqual(listOutbound(w, { module: "calendar", action: "add" }).map((one) => one.id), [queued.id]);
  assert.deepEqual(listOutbound(w, { module: "calendar", action: "delete" }), [], "one kind of change");
  assert.deepEqual(listOutbound(w, { module: "mail", action: "add" }), [], "one module's");

  assert.equal(claimOutbound(w, "mail"), null, "each module claims its own");
  const claimed = claimOutbound(w, "calendar")!;
  assert.deepEqual([claimed.state, claimed.attempts], ["sending", 1]);
  assert.equal(claimOutbound(w, "calendar"), null, "one delivery at a time");
  finishOutbound(w, claimed.id, { state: "done", result: { id: "evt1" } });
  assert.deepEqual(outboundNotices(w), [], "a change that went through is not told (status-and-speech.md)");
  assert.throws(() => finishOutbound(w, claimed.id, { state: "done" }), /done, not being sent/);
});

test("of what one proposal changed, only a failure is told, on its own", () => {
  const w = world();
  const previews = ["Add “Lab” to Me", "Add “Review” to Me", "Add “Final” to Me"];
  const proposal = openProposal(w, { title: "Plan the week?", summary: "", steps: previews.map((preview) => ({ op: "calendar.add", input: {}, preview })) });
  acceptProposal(w, proposal.id, (step) => { enqueueOutbound(w, { module: "calendar", action: "add", payload: { account: "me@example.com" }, preview: step.preview, idempotent: true }); });
  const deliver = (state: "done" | "failed") => {
    const claimed = claimOutbound(w, "calendar")!;
    finishOutbound(w, claimed.id, state === "done" ? { state } : { state, error: "Forbidden" });
  };
  deliver("done");
  deliver("failed");
  assert.deepEqual(outboundNotices(w).map((payload) => [payload.state, payload.preview]), [["failed", previews[1]]]);
  deliver("done");
  assert.deepEqual(outboundNotices(w).map((payload) => payload.state), ["failed"]);
});

test("a declined or failed proposal leaves nothing to deliver", () => {
  const w = world();
  const proposal = openProposal(w, { title: "Send?", summary: "", steps: [{ op: "mail.send", input: {}, preview: "Email Leo" }] });
  acceptProposal(w, proposal.id, () => {
    enqueueOutbound(w, { module: "mail", action: "send", payload: {}, preview: "Email Leo", idempotent: false });
    throw new Error("a later step failed");
  });
  assert.deepEqual(listOutbound(w), [], "it rolled back with the decision");
});

test("retries: an idempotent change waits for the next pass until it gives up; one that is not becomes unknown", () => {
  const w = world();
  const event = enqueueOutbound(w, { module: "calendar", action: "add", payload: {}, preview: "Add", idempotent: true });
  const email = enqueueOutbound(w, { module: "mail", action: "send", payload: {}, preview: "Email Leo", idempotent: false });
  const tried = new Set<string>();
  for (let attempt = 1; attempt < OUTBOUND_MAX_ATTEMPTS; attempt++) {
    const claimed = claimOutbound(w, "calendar", tried)!;
    tried.add(claimed.id);
    assert.equal(retryOutbound(w, claimed.id, "Google could not be reached").state, "queued");
    assert.equal(claimOutbound(w, "calendar", tried), null, "not again in the same pass");
    tried.clear();
  }
  retryOutbound(w, claimOutbound(w, "calendar")!.id, "Google could not be reached");
  assert.equal(listOutbound(w, { module: "calendar" })[0].state, "failed");
  assert.equal(listOutbound(w, { module: "calendar" })[0].id, event.id);

  claimOutbound(w, "mail");
  assert.equal(retryOutbound(w, email.id, "connection reset").state, "unknown", "an email is never sent twice");
  assert.deepEqual(outboundNotices(w).map((payload) => payload.state), ["failed", "unknown"]);
});

test("a home node that stopped mid-delivery: idempotent changes go back in the queue, the rest are unknown and told", () => {
  const w = world();
  enqueueOutbound(w, { module: "calendar", action: "move", payload: {}, preview: "Move standup", idempotent: true });
  enqueueOutbound(w, { module: "mail", action: "send", payload: {}, preview: "Email Leo", idempotent: false });
  claimOutbound(w, "calendar");
  claimOutbound(w, "mail");
  assert.equal(interruptOutbound(w), 2);
  assert.deepEqual(listOutbound(w).map((outbound) => [outbound.module, outbound.state]), [["calendar", "queued"], ["mail", "unknown"]]);
  assert.deepEqual(outboundNotices(w), [{ outboundId: listOutbound(w)[1].id, module: "mail", action: "send", state: "unknown", preview: "Email Leo", error: "Zirma stopped while sending this" }]);
  assert.equal(interruptOutbound(w), 0);
});

test("a change the user made with their own hands is told only when it did not go through", () => {
  const w = world();
  const typed = enqueueOutbound(w, { module: "calendar", action: "add", payload: {}, preview: "Add “Lunch”", idempotent: true, quiet: true });
  assert.equal(typed.quiet, true);
  finishOutbound(w, claimOutbound(w, "calendar")!.id, { state: "done" });
  assert.deepEqual(outboundNotices(w), [], "it went through: they watched it happen");

  enqueueOutbound(w, { module: "calendar", action: "edit", payload: {}, preview: "Change “Lunch”", idempotent: true, quiet: true });
  finishOutbound(w, claimOutbound(w, "calendar")!.id, { state: "failed", error: "Google refused (403)" });
  assert.deepEqual(outboundNotices(w).map((payload) => [payload.state, payload.preview]), [["failed", "Change “Lunch”"]]);
});

test("the last few since a time: only those are read, in the order the whole list has, ties included", () => {
  const w = world();
  const day = 86_400_000, start = Date.UTC(2026, 0, 1);
  const send = (at: number, n: number) => enqueueOutbound(w, { module: "mail", action: "send", payload: { n }, preview: `Email ${n}`, idempotent: false, now: at });
  for (let n = 0; n < 40; n++) send(start + n * day, n);
  // Three made in one instant: the whole list keeps them in the order they were made.
  for (let n = 40; n < 43; n++) send(start + 40 * day, n);
  enqueueOutbound(w, { module: "mail", action: "star", payload: {}, preview: "Star it", idempotent: true, now: start + 41 * day });
  const since = new Date(start + 20 * day).toISOString();
  const ids = (list: { id: string }[]) => list.map((one) => one.id);
  const whole = listOutbound(w, { module: "mail", action: "send" }).filter((one) => one.createdAt >= since);
  assert.deepEqual(ids(listOutbound(w, { module: "mail", action: "send", since })), ids(whole), "since alone: everything from then on");
  assert.deepEqual(ids(listOutbound(w, { module: "mail", action: "send", since, latest: 5 })), ids(whole.slice(-5)));
  assert.deepEqual(listOutbound(w, { module: "mail", action: "send", since, latest: 5 }).map((one) => (one.payload as { n: number }).n), [38, 39, 40, 41, 42]);
  assert.deepEqual(ids(listOutbound(w, { module: "mail", action: "send", since, latest: 100 })), ids(whole), "fewer than asked: all of them");
  assert.deepEqual(listOutbound(w, { module: "mail", action: "send", latest: 0 }), []);
});

const QUESTION = { message: "Invite guest@example.com?", choices: [{ value: "ALLOW_ONCE" }, { value: "DENY_ONCE", refuses: true }] };
test("a change the service asks about first waits, unsent and not counted as a try, until the user answers", () => {
  const w = world();
  enqueueOutbound(w, { module: "calendar", action: "add", payload: { account: "me@example.com" }, preview: "Add “Dinner” to Me", idempotent: false });
  const { id } = claimOutbound(w, "calendar")!;
  const asked = askOutbound(w, id, QUESTION);
  assert.deepEqual([asked.state, asked.attempts, asked.question, asked.answer], ["queued", 0, QUESTION, null]);
  assert.deepEqual(outboundNotices(w), [{ outboundId: id, module: "calendar", action: "add", state: "asking", preview: "Add “Dinner” to Me", question: QUESTION, account: "me@example.com" }]);
  // Nothing is sent meanwhile, and what comes after it is not held up.
  assert.equal(outboundReady(w).size, 0);
  assert.equal(claimOutbound(w, "calendar"), null);
  const after = enqueueOutbound(w, { module: "calendar", action: "add", payload: {}, preview: "Add “Lunch” to Me", idempotent: true });
  assert.equal(claimOutbound(w, "calendar")!.id, after.id);
  finishOutbound(w, after.id, { state: "done" });

  assert.throws(() => answerOutbound(w, id, "ALLOW_ALL"), { code: "invalid" });
  answerOutbound(w, id, "ALLOW_ONCE");
  assert.deepEqual(outboundNotices(w), [], "answered, so no longer asked");
  assert.throws(() => answerOutbound(w, id, "DENY_ONCE"), { code: "gone" }, "another device's late answer");
  const again = claimOutbound(w, "calendar")!;
  assert.deepEqual([again.id, again.attempts, again.answer], [id, 1, "ALLOW_ONCE"]);
  // Asked something else this time: the old answer is not for it.
  const other = { message: "Invite guest@example.com and two more?", choices: QUESTION.choices };
  assert.deepEqual([askOutbound(w, id, other).answer, outboundNotices(w).map((payload) => (payload.question as typeof QUESTION).message)], [null, [other.message]]);
  // A device that still shows the first question, or any before this one, answers that and not this.
  assert.throws(() => answerOutbound(w, id, "ALLOW_ONCE"), { code: "gone" });
  assert.throws(() => answerOutbound(w, id, "ALLOW_ONCE", 3), { code: "gone" });
  assert.deepEqual([outboundNotices(w).map((payload) => (payload.question as { asked?: number }).asked), claimOutbound(w, "calendar")], [[2], null]);
  assert.equal(answerOutbound(w, id, "ALLOW_ONCE", 2).answer, "ALLOW_ONCE");
});

test("a no to the service's question ends the change, and is not told back to the user as a failure", () => {
  const w = world();
  enqueueOutbound(w, { module: "calendar", action: "add", payload: {}, preview: "Add “Dinner” to Me", idempotent: false });
  const { id } = claimOutbound(w, "calendar")!;
  askOutbound(w, id, QUESTION);
  assert.equal(answerOutbound(w, id, "DENY_ONCE").state, "failed");
  assert.deepEqual([outboundNotices(w), claimOutbound(w, "calendar")], [[], null]);
});
