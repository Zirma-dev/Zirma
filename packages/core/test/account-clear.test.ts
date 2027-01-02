/** What goes with an account that is disconnected (src/account-clear.ts): all Zirma was told of it and said from then on,
 * none of what the user said. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  acceptProposal, accountsRead, askOutbound, ASSISTANT_ACTOR, chatsThatRead, claimOutbound, clearChanges, clearTold, commandReplay, CORE_MIGRATIONS, createRunDrain, enqueueOutbound, finishOutbound, getConversation, getProposal, getRun,
  isGuarded, listEvents, listOpenProposals, listOutbound, noteAccountRead, openProposal, openWorld, outboundWaiting, readsCleared, recordDomainEvent, requestCancel, runCommand, runsSoFar, runsTold, saidBefore, settleWork, submitRun, tidyWorld,
  updateConversation, withCoreContext, workAfterReading, workLeft, workTaken, writtenSince, type Actor, type RunTool, type ViewContext, type World,
} from "../src/index.ts";

const ME = "me@example.com";
/** A world where a question with "calendar" in it reads the account, which says SECRET. */
function setup(t: TestContext) {
  const w = openWorld(":memory:", CORE_MIGRATIONS);
  t.after(() => w.close());
  const read: RunTool = {
    name: "calendar_list", label: "Calendar", description: "", parameters: { type: "object" },
    execute: () => {
      noteAccountRead(w, ME, true);
      w.tx(() => recordDomainEvent(w, { kind: "todo.added", subject: "todo:1", payload: { title: "Call the dentist" } }));
      return { text: "SECRET at ten.", sources: { calendar: [{ id: "e1", title: "SECRET" }] } };
    },
  };
  const propose: RunTool = {
    name: "propose", label: "Propose", description: "", parameters: { type: "object" },
    execute: () => openProposal(w, { title: "Move SECRET", summary: "", steps: [{ op: "todo.add", input: { text: "SECRET", mark: "mark-1" }, preview: "SECRET" }] }).id,
  };
  const drain = createRunDrain(w, {
    async submit(request) {
      const reads = /calendar/.test(request.goal);
      if (reads) await request.tools[0].execute({}, new AbortController().signal);
      if (/propose/.test(request.goal)) await request.tools[1].execute({}, new AbortController().signal);
      request.onThought?.({ text: reads || /more/.test(request.goal) ? "SECRET is at ten." : "Nothing to look up.", ms: 900 });
      return { reply: /hello/.test(request.goal) ? "Hello." : "You have SECRET." };
    },
  }, { owner: "test", profiles: { assistant: { instructions: "", tools: [read, propose] } } });
  let count = 0;
  const ask = async (goal: string, conversationId?: string, context?: ViewContext) => {
    const { run } = submitRun(w, { requestId: `r${++count}`, goal, profile: "assistant", ...(conversationId ? { conversationId } : {}), ...(context ? { context } : {}) });
    await drain.kick();
    return getRun(w, run.id).run;
  };
  return { w, ask };
}
/** The rows that still say SECRET. */
const secrets = (w: World) => ["core_runs", "core_events", "core_run_sources", "core_run_replies", "core_notices", "core_proposals", "core_conversations", "core_outbound", "core_commands"]
  .flatMap((table) => w.db.prepare(`SELECT * FROM ${table}`).all().map((row) => JSON.stringify(row)).filter((row) => row.includes("SECRET")).map((row) => `${table} ${row}`));

test("what Zirma said goes from the run that read the account on; before it, and the user's own words, stay", async (t) => {
  const { w, ask } = setup(t);
  const before = await ask("hello"), first = await ask("my calendar", before.conversationId), after = await ask("more of it, and propose", before.conversationId), other = await ask("hello again");
  assert.deepEqual(runsTold(w, ME), [first.id, after.id]);

  clearTold(w, ME);
  const replies = [before, first, after, other].map((run) => getRun(w, run.id).run.outcome);
  assert.deepEqual(replies.map((outcome) => [outcome!.status, outcome!.reply, !!outcome!.removed]), [["completed", "Hello.", false], ["completed", undefined, true], ["completed", undefined, true], ["completed", "Hello.", false]]);
  assert.deepEqual([first, after].map((run) => getRun(w, run.id).run.goal), ["my calendar", "more of it, and propose"]);
  assert.deepEqual(secrets(w), []);
  assert.deepEqual(listOpenProposals(w), []);
  const told = listEvents(w, { limit: 500 }).events;
  assert.deepEqual(told.filter((event) => event.kind === "run.thought").map((event) => event.runId), [before.id, other.id]);
  assert.deepEqual(told.filter((event) => event.kind === "conversation.cleared").map((event) => event.subject), [`conversation:${before.conversationId}`]);

  // Kept until the engine's copy is gone too; then the conversation is no longer one that read it, until it reads again.
  assert.deepEqual(accountsRead(w), [ME]);
  readsCleared(w, ME);
  assert.deepEqual([accountsRead(w), chatsThatRead(w, ME), isGuarded(w, before.conversationId)], [[], [], false]);
  // What is said there in between is none of it, however often the account is cleared.
  const between = await ask("hello once more", before.conversationId);
  clearTold(w, ME);
  const again = await ask("my calendar again", before.conversationId);
  assert.deepEqual([accountsRead(w), runsTold(w, ME)], [[ME], [again.id]]);
  clearTold(w, ME);
  readsCleared(w, ME);
  assert.deepEqual([between, again].map((run) => getRun(w, run.id).run.outcome!.reply), ["Hello.", undefined]);
  assert.deepEqual(chatsThatRead(w, ME), []);
});

test("what an access given anew reads is not cleared with the one before it", async (t) => {
  const { w, ask } = setup(t);
  const old = await ask("my calendar"), upTo = runsSoFar(w), anew = await ask("my calendar");
  clearTold(w, ME, upTo);
  readsCleared(w, ME, upTo);
  assert.deepEqual([old, anew].map((run) => getRun(w, run.id).run.outcome!.reply), [undefined, "You have SECRET."]);
  assert.deepEqual([chatsThatRead(w, ME), isGuarded(w, anew.conversationId)], [[anew.conversationId], true]);
});

test("a title written after an answer that is gone is the user's first words again; one the user gave stays", async (t) => {
  const { w, ask } = setup(t);
  const [written, given, early] = [await ask("my calendar today"), await ask("my calendar tomorrow"), await ask("hello")];
  const rename = (id: string, title: string, actor: Actor) => w.tx((db) => {
    db.prepare("UPDATE core_conversations SET title = ? WHERE id = ?").run(title, id);
    recordDomainEvent(w, { kind: "conversation.renamed", subject: `conversation:${id}`, actor, payload: { title } });
  });
  rename(written.conversationId, "About SECRET", ASSISTANT_ACTOR);
  updateConversation(w, given.conversationId, { title: "Mine" });
  rename(early.conversationId, "Greetings", ASSISTANT_ACTOR);
  await ask("my calendar too", early.conversationId);
  clearTold(w, ME);
  assert.deepEqual([written, given, early].map((run) => getConversation(w, run.conversationId).title), ["my calendar today", "Mine", "Greetings"]);
  assert.deepEqual(secrets(w), []);
});

test("a run that is told of the account and ends after all was cleared is cleared by doing it again", async (t) => {
  const { w, ask } = setup(t);
  const { conversationId } = await ask("my calendar");
  const going = submitRun(w, { requestId: "going", goal: "more", profile: "assistant", conversationId }).run;
  requestCancel(w, going.id);
  clearTold(w, ME);
  clearTold(w, ME);
  assert.deepEqual(getRun(w, going.id).run.outcome, { status: "cancelled", receipts: [] });
  assert.deepEqual(secrets(w), []);
});

test("what was done after reading it is found, by the runs and by a yes to what they proposed", async (t) => {
  const { w, ask } = setup(t);
  await ask("hello");
  const run = await ask("my calendar, and propose"), [proposal] = listOpenProposals(w);
  acceptProposal(w, proposal.id, () => { recordDomainEvent(w, { kind: "todo.added", subject: "todo:2", payload: {} }); });
  const found = () => { const work = workAfterReading(w, ME); return [work.runs, work.marks, work.events.map((event) => event.subject)]; };
  const all = [[run.id], ["mark-1"], ["todo:1", "todo:2"]];
  assert.deepEqual(found(), all);
  assert.deepEqual(workAfterReading(w, "other@example.com"), { runs: [], marks: [], events: [] });

  // It is found as well once everything else is gone, and what is done there afterwards is not added to it.
  clearTold(w, ME);
  readsCleared(w, ME);
  await ask("hello", run.conversationId);
  assert.deepEqual([found(), listOpenProposals(w), secrets(w)], [all, [], []]);
  // The user has said what goes; one thing could not be reached. It alone is still to do, and nothing to ask about.
  settleWork(w, ME, { shown: ["note:Trip", "note:Plan", "todo:1"], left: ["note:Trip", "note:Plan"] });
  assert.deepEqual([found(), workAfterReading(w, ME, true).runs, [...workLeft(w)]], [[[], [], []], [run.id], [[ME, ["note:Plan", "note:Trip"]]]]);
  workTaken(w, ME, ["note:Plan"]);
  assert.deepEqual([workAfterReading(w, ME, true).runs, [...workLeft(w)]], [[run.id], [[ME, ["note:Trip"]]]]);
  workTaken(w, ME, ["note:Trip"]);
  assert.deepEqual([workAfterReading(w, ME, true).runs, w.db.prepare("SELECT count(*) AS n FROM core_account_work").get()!.n], [[], 0]);
});

test("Zirma's AI shut out: what it was still to change goes, also elsewhere if it came of what was read; what the user changes stays", async (t) => {
  const { w, ask } = setup(t);
  await ask("my calendar, and propose");
  const [told] = listOpenProposals(w), OTHER = "other@example.com";
  const proposed = (account: string) => openProposal(w, { title: "Add", summary: "", steps: [{ op: "calendar.add", input: { account }, preview: "Add" }] });
  const [open, accepted, elsewhere] = [proposed(ME), proposed(ME), proposed(OTHER)];
  acceptProposal(w, accepted.id, () => {});
  const change = (name: string, account: string, proposalId?: string) => {
    const make = () => enqueueOutbound(w, { module: "calendar", action: "add", payload: { account, name }, preview: name, idempotent: true });
    return proposalId ? withCoreContext({ actor: "user", proposalId }, make) : make();
  };
  const sent = change("sent by the AI", ME, accepted.id);
  claimOutbound(w, "calendar");
  finishOutbound(w, sent.id, { state: "done" });
  const going = change("told, and on its way", OTHER, told.id);
  claimOutbound(w, "calendar");
  change("told, elsewhere", OTHER, told.id); change("waiting", ME, accepted.id); change("by hand", ME); change("another account's", OTHER, elsewhere.id);
  const names = () => listOutbound(w).map((one) => one.preview);
  assert.deepEqual(outboundWaiting(w, ME, [told.id]), { ai: 2, all: 3 });

  clearTold(w, ME);
  assert.deepEqual(names(), ["sent by the AI", "told, and on its way", "by hand", "another account's"]);
  assert.deepEqual(listOpenProposals(w).map((one) => one.id), [elsewhere.id], "nothing is left to say yes to that could not be done");
  assert.throws(() => getProposal(w, open.id));
  // Asked about by the service after all was cleared: it goes when that is done again.
  askOutbound(w, going.id, { message: "SECRET?", choices: [{ value: "ALLOW" }] });
  clearTold(w, ME);
  assert.deepEqual(names(), ["sent by the AI", "by hand", "another account's"]);
  assert.deepEqual(secrets(w), []);
});

test("what a command answered of something that went keeps only that it was carried out; other answers stay whole", (t) => {
  const { w } = setup(t), ago = w.now() - 20 * 86_400_000, OTHER = "other@example.com";
  const send = (account: string, requestId: string, body: string) => runCommand(w, { requestId, command: "mail.send", input: { account }, now: ago }, () => ({ queued: enqueueOutbound(w, { module: "mail", action: "send", payload: { account, body }, preview: body, idempotent: false }).id })).result;
  const mine = send(ME, "mine", "SECRET"), theirs = send(OTHER, "theirs", "Hello");
  const proposal = openProposal(w, { title: "Send SECRET", summary: "", steps: [{ op: "mail.send", input: { account: ME, body: "SECRET" }, preview: "SECRET" }] });
  runCommand(w, { requestId: "yes", command: "proposal.accept", input: {} }, () => ({ proposal: { ...proposal, state: "executed" }, n: 2, [`${ME}`]: "SECRET" }));
  runCommand(w, { requestId: "day", command: "calendar.create", input: {} }, () => ({ id: `${ME}:abc`, k: "SECRET", changed: true }));
  runCommand(w, { requestId: "todo", command: "todo.add", input: {} }, () => ({ todo: { id: "t", title: "Call the dentist" } }));
  const answer = (requestId: string, command: string, input: unknown) => commandReplay<Record<string, unknown>>(w, { requestId, command, input })!.result;

  clearChanges(w, ME);
  assert.deepEqual(secrets(w), []);
  assert.deepEqual([answer("mine", "mail.send", { account: ME }), answer("theirs", "mail.send", { account: OTHER })], [mine, theirs]);
  const { proposal: bare, ...rest } = answer("yes", "proposal.accept", {}) as { proposal: Record<string, unknown> };
  assert.deepEqual([rest, bare.id, bare.state, bare.title, bare.createdAt], [{ n: 2 }, proposal.id, "executed", "", proposal.createdAt]);
  assert.deepEqual(answer("day", "calendar.create", {}), { id: "", k: "", changed: true });
  assert.deepEqual(answer("todo", "todo.add", {}), { todo: { id: "t", title: "Call the dentist" } });

  // A device may hold that draft for as long as it likes: both messages went out once, and neither goes again.
  tidyWorld(w, { now: w.now() + 60 * 86_400_000 });
  assert.deepEqual(["mine", "theirs", "yes", "day", "todo"].map((id) => !!w.db.prepare("SELECT 1 FROM core_commands WHERE request_id = ?").get(id)), [true, true, false, false, false]);
});

test("the changes made at the account go, done or waiting, and what its pages showed when something was asked", async (t) => {
  const { w, ask } = setup(t);
  enqueueOutbound(w, { module: "calendar", action: "add", payload: { account: ME, title: "SECRET" }, preview: "SECRET", idempotent: true });
  openProposal(w, { title: "Add SECRET", summary: "", steps: [{ op: "calendar.add", input: { account: ME, title: "SECRET" }, preview: "SECRET" }] });
  const other = openProposal(w, { title: "Add", summary: "", steps: [{ op: "calendar.add", input: { account: "other@example.com", title: "Theirs" }, preview: "Theirs" }] });
  const run = await ask("hello", undefined, { view: "calendar.week", summary: "SECRET at ten", open: { id: "e1", title: "SECRET" } } as ViewContext);
  const today = await ask("hello", undefined, { view: "core.today", summary: "3 events" } as ViewContext);
  const note = await ask("hello", undefined, { view: "note.list", summary: "12 pages", open: { id: "Trip", title: "Trip" } } as ViewContext);
  clearChanges(w, ME);
  assert.deepEqual(secrets(w), []);
  assert.deepEqual(listOpenProposals(w).map((one) => one.id), [other.id]);
  assert.deepEqual([run, today, note].map(({ id }) => getRun(w, id).run.context), [{ view: "calendar.week", open: { id: "e1" } }, { view: "core.today" }, { view: "note.list", summary: "12 pages", open: { id: "Trip", title: "Trip" } }], "a page with nothing of an account keeps what it said");
});

test("what a thing said before a piece of work is found through each of its changes, and only while it still says what that work wrote", (t) => {
  const { w } = setup(t), long = "x".repeat(200);
  assert.equal(saidBefore([["one", "two"], ["two", "three"]], "three"), "one");
  assert.equal(saidBefore([[null, "two"]], "two"), "", "it had no words");
  assert.equal(saidBefore([], "one"), "one");
  assert.equal(saidBefore([["one", "two"]], "mine"), null, "the user's words");
  assert.equal(saidBefore([["one", "two"], ["four", "three"]], "three"), null, "changed in between by someone else");
  // The log has the start of what is long: what is cut off is not put back.
  assert.equal(saidBefore([[long, "two"]], "two"), null);
  assert.equal(saidBefore([[long, "two"]], "two", Infinity), long);
  assert.equal(saidBefore([["one", long]], `${long} and more`), "one");

  const say = (subject: string, words: string) => w.tx(() => recordDomainEvent(w, { kind: "todo.updated", subject, payload: { words } }));
  say("todo:1", "Zirma's");
  say("todo:2", "Zirma's");
  say("todo:2", "Zirma's again");
  const work = { runs: [], marks: [], events: listEvents(w, { limit: 50 }).events }, worded = (event: { payload: Record<string, unknown> }) => !!event.payload.words;
  say("todo:1", "");
  assert.deepEqual(["todo:1", "todo:2"].map((subject) => writtenSince(w, work, subject, worded)), [false, false]);
  say("todo:1", "The user's");
  assert.deepEqual(["todo:1", "todo:2"].map((subject) => writtenSince(w, work, subject, worded)), [true, false]);
});
