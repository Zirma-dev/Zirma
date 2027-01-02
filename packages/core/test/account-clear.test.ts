/** What goes with an account that is disconnected (src/account-clear.ts): all Zirma was told of it and said from then on,
 * none of what the user said. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  accountsRead, ASSISTANT_ACTOR, chatsThatRead, clearChanges, clearTold, CORE_MIGRATIONS, createRunDrain, enqueueOutbound, getConversation, getRun, listEvents, listOpenProposals, noteAccountRead, openProposal, openWorld,
  readsCleared, recordDomainEvent, requestCancel, runsTold, submitRun, updateConversation, workAfterReading, type Actor, type RunTool, type ViewContext, type World,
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
    execute: () => openProposal(w, { title: "Move SECRET", summary: "", steps: [{ op: "todo.add", input: { text: "SECRET" }, preview: "SECRET" }] }).id,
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
  readsCleared(w, ME, false);
  assert.deepEqual([accountsRead(w), chatsThatRead(w, ME)], [[], [{ id: before.conversationId, cleared: true }]]);
  await ask("my calendar again", before.conversationId);
  assert.deepEqual(accountsRead(w), [ME]);
  readsCleared(w, ME, true);
  assert.deepEqual(chatsThatRead(w, ME), []);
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
  const work = workAfterReading(w, ME);
  assert.deepEqual([work.runs, work.proposals.map((one) => one.id), work.events.map((event) => event.kind)], [[run.id], [proposal.id], ["todo.added"]]);
  assert.deepEqual(workAfterReading(w, "other@example.com"), { runs: [], proposals: [], events: [] });
});

test("the changes made at the account go, done or waiting, and what its pages showed when something was asked", async (t) => {
  const { w, ask } = setup(t);
  enqueueOutbound(w, { module: "calendar", action: "add", payload: { account: ME, title: "SECRET" }, preview: "SECRET", idempotent: true });
  openProposal(w, { title: "Add SECRET", summary: "", steps: [{ op: "calendar.add", input: { account: ME, title: "SECRET" }, preview: "SECRET" }] });
  const other = openProposal(w, { title: "Add", summary: "", steps: [{ op: "calendar.add", input: { account: "other@example.com", title: "Theirs" }, preview: "Theirs" }] });
  const run = await ask("hello", undefined, { view: "calendar.week", summary: "SECRET at ten", open: { id: "e1", title: "SECRET" } } as ViewContext);
  const note = await ask("hello", undefined, { view: "note.list", open: { id: "Trip", title: "Trip" } } as ViewContext);
  clearChanges(w, ME);
  assert.deepEqual(secrets(w), []);
  assert.deepEqual(listOpenProposals(w).map((one) => one.id), [other.id]);
  assert.deepEqual([run, note].map(({ id }) => getRun(w, id).run.context), [{ view: "calendar.week", open: { id: "e1" } }, { view: "note.list", open: { id: "Trip", title: "Trip" } }]);
});
