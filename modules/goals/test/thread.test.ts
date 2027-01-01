/** A long-term goal's main thread (docs/design/desk.md §4, §4.1): the conversation that began on its main thread page;
 * the words Zirma is told there and nowhere else; its drafts of the two pages, which wait quietly for the user's yes
 * and are written only then, over nothing the user wrote meanwhile. The goals are made up, in a temporary folder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptProposal, CORE_MIGRATIONS, getProposal, listOpenProposals, markRevising, openWorld, submitRun, withCoreContext, type World } from "@zirma/core";
import { applyStep, invokeOp, moduleTalkGuidance, runQuery, runTools } from "@zirma/module-kit";
import { createNotesModule, indexLibrary, savePage } from "@zirma/module-notes";
import { createGoalsModule, indexGoals, type GoalDetail } from "../src/index.ts";

function setup(locale: "zh" | "en" = "en") {
  const root = mkdtempSync(join(tmpdir(), "zirma-goal-thread-test-"));
  const notes = createNotesModule({ defaultRoot: root });
  const module = createGoalsModule({ notes });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library, id: libraryId } = notes.library(world);
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [notes, module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  const goal = (sentence: string, name: string) => (op("goal.create", { sentence, name }) as { id: string }).id;
  const detail = (id: string) => runQuery([module], world, "goal.detail", { id }) as GoalDetail;
  /** A question asked from a goal's overview or main thread (its context names the overview page), or elsewhere. */
  const ask = (words: string, context?: { view: string; open: { id: string; containerId?: string }; things: string }, conversationId?: string) =>
    submitRun(world, { requestId: `ask-${++n}`, goal: words, profile: "assistant", ...(context ? { context } : {}), ...(conversationId ? { conversationId } : {}) }).run;
  const onThread = (id: string) => ({ view: "goal.home", open: { id: detail(id).pages.overview!, containerId: id }, things: "note" });
  /** Asked in a conversation of its own there: its context names the goal's own file. */
  const inGoal = (id: string) => ({ view: "goal.home", open: { id: detail(id).page, containerId: id }, things: "note" });
  /** A tool of the module, called in a turn of `run`, taken up as the executor takes one (it holds the run's lease). */
  const tool = async (run: { id: string }, name: string, params: Record<string, unknown>) => {
    const found = runTools(world, [module]).find((one) => one.name === name);
    assert.ok(found, `the tool ${name}`);
    world.db.prepare("UPDATE core_runs SET state = 'running', lease_owner = 'test', lease_until = ? WHERE id = ?").run(new Date(Date.now() + 3_600_000).toISOString(), run.id);
    return withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, async () => String(await found.execute(params, new AbortController().signal)));
  };
  const accept = (id: string) => acceptProposal(world, id, (step) => { const answer = applyStep(world, [notes, module], step) as { error?: string }; if (answer?.error) throw new Error(answer.error); });
  const said = (conversationId: string) => moduleTalkGuidance(world, [notes, module], conversationId);
  const chats = (id: string) => (runQuery([module], world, "goal.chats", { id }) as { id: string }[]).map((one) => one.id);
  /** The notes kept in another folder from now on, read in. */
  const moveTo = (folder: string) => {
    op("note.library", { root: folder });
    indexLibrary(world, notes.library(world).library, true);
    indexGoals(world, notes);
  };
  return { world, root, module, library, libraryId, op, goal, detail, ask, onThread, inGoal, tool, accept, said, chats, moveTo };
}

test("a goal's main thread is the conversation begun on its overview, and stays it; before the first, none", async () => {
  const { goal, detail, ask, onThread, inGoal } = setup();
  const id = goal("Understand transformers well enough to explain them", "Transformers");
  const other = goal("Ship a small podcast tool", "Podcast tool");
  // A new folder: no thread yet, and neither page.
  assert.equal(detail(id).thread, null);
  assert.deepEqual([detail(id).pages.picture, detail(id).pages.route], [null, null]);
  // A question elsewhere, even on the goal's pages, starts no thread.
  ask("what is this?", { view: "goal.home", open: { id: `${detail(id).folder}/Big picture` }, things: "note" });
  assert.equal(detail(id).thread, null);
  const first = ask("I keep meeting large models at work", onThread(id));
  assert.equal(detail(id).thread, first.conversationId);
  // Going on with it keeps it; the other goal has none.
  ask("and I want to build a small one", undefined, first.conversationId);
  assert.equal(detail(id).thread, first.conversationId);
  assert.equal(detail(other).thread, null);
  // Any number of others begun beside it leave it the main thread.
  ask("something else altogether", inGoal(id));
  assert.equal(detail(id).thread, first.conversationId);
});

test("a goal from before its main thread stayed the same one may have had several: the one last asked there is it, and stays it", async () => {
  const { world, goal, detail, ask, onThread, inGoal, tool, accept, said } = setup();
  const later = () => new Promise((resolve) => setTimeout(resolve, 5));
  const id = goal("Understand transformers well enough to explain them", "Transformers");
  const first = ask("that's it", onThread(id));
  await tool(first, "goal_draft", { page: "picture", text: "Why large models work, not only how to use them." });
  accept(listOpenProposals(world)[0]!.id);
  assert.equal(detail(id).settled.length, 1);
  await later();
  const second = ask("a new start", onThread(id));
  assert.equal(detail(id).thread, second.conversationId);
  assert.deepEqual(detail(id).settled, []);
  // Gone on with from the side, or from the Chats page, the earlier one is a conversation of its own.
  for (const from of [inGoal(id), undefined]) {
    await later();
    ask("back to this", from, first.conversationId);
    assert.equal(detail(id).thread, second.conversationId);
  }
  assert.match(said(first.conversationId), /not the goal's main thread/);
  assert.match(said(second.conversationId), /main thread of one of the user's long-term goals/);
});

test("a goal's conversations are the ones begun on its overview or a page of its folder, the latest first", async () => {
  const { world, module, op, goal, ask, onThread } = setup();
  const id = goal("Understand transformers well enough to explain them", "Transformers"), other = goal("", "Podcast tool");
  const talks = () => (runQuery([module], world, "goal.chats", { id }) as { id: string }[]).map((one) => one.id);
  assert.deepEqual(talks(), []);
  const about = { view: "goal.home", things: "note" };
  const main = ask("where do I begin", onThread(id));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const page = ask("what is this?", { ...about, open: { id: (op("goal.page", { id, which: "picture" }) as { page: string }).page } });
  ask("elsewhere", { ...about, open: { id: "A page of my own" } });
  ask("the other's", onThread(other));
  assert.deepEqual(talks(), [page.conversationId, main.conversationId]);
});

test("any other conversation begun in a goal is told which goal it is in, wherever it is gone on with, and what is not done there", async () => {
  const { goal, op, ask, onThread, inGoal, tool, said } = setup();
  const id = goal("Understand transformers well enough to explain them", "Transformers");
  ask("where do I begin", onThread(id));
  const own = ask("what should I cook tonight?", inGoal(id));
  const page = ask("what is this?", { ...inGoal(id), open: { id: (op("goal.page", { id, which: "picture" }) as { page: string }).page, containerId: id } });
  for (const { conversationId } of [own, page]) {
    const words = said(conversationId);
    assert.match(words, /begun in one of the user's long-term goals, “Transformers” \(goal id .+\): Understand transformers well enough to explain them/);
    assert.match(words, /not the goal's main thread/);
    assert.doesNotMatch(words, /How to talk here/);
  }
  ask("and tomorrow?", undefined, own.conversationId);
  assert.match(said(own.conversationId), /“Transformers”/);
  assert.match(await tool(own, "goal_draft", { page: "route", text: "## One\n- a step" }), /not a goal's main thread/);
  assert.equal(said(ask("what's on today?").conversationId), "");
  op("goal.remove", { id });
  assert.equal(said(own.conversationId), "", "with the goal gone, nothing is said of it");
});

test("Zirma is told what the thread is for there, and only there, with the goal as its files say it now", () => {
  const { goal, detail, ask, onThread, said } = setup();
  const id = goal("Understand transformers well enough to explain them", "Transformers");
  const thread = ask("why I want it", onThread(id)).conversationId;
  const elsewhere = ask("what's on today?").conversationId;
  const words = said(thread);
  assert.match(words, /main thread of one of the user's long-term goals, “Transformers”/);
  assert.match(words, /Understand transformers well enough to explain them/);
  assert.match(words, /one question at a time/i);
  assert.match(words, /The big picture: none\. That is fine/);
  assert.match(words, /Do not interview them/);
  assert.match(words, /Write in English/);
  assert.equal(said(elsewhere), "");
  assert.equal(detail(id).thread, thread);
});

test("a draft waits quietly in the thread; only the newest of a page stands; agreed, it is written and the page counts", async () => {
  const { world, library, goal, detail, ask, onThread, tool, accept, said } = setup();
  const id = goal("Understand transformers well enough to explain them", "Transformers");
  const run = ask("that's it", onThread(id));
  const first = await tool(run, "goal_draft", { page: "picture", text: "Why large models work, not only how to use them.", why: "What and why" });
  assert.match(first, /^Drafted\./);
  const [draft] = listOpenProposals(world);
  assert.ok(draft);
  assert.equal(draft.conversationId, run.conversationId);
  assert.equal(draft.runId, run.id);
  assert.equal(draft.quiet, true);
  assert.equal(draft.steps[0]!.op, "goal.write");
  // The same words again: already waiting. New words: the older draft leaves, the newer stands alone.
  assert.match(await tool(run, "goal_draft", { page: "picture", text: "Why large models work, not only how to use them." }), /already waiting/);
  // "Change it": a turn in the thread is asked to write it again; the thread shows that turn as the user's own words.
  const again = ask("Change your earlier proposal …", undefined, run.conversationId);
  markRevising(world, draft.id, "add: build a small one", again.id);
  assert.deepEqual(detail(id).revised, [{ runId: again.id, request: "add: build a small one" }]);
  assert.match(await tool(again, "goal_draft", { page: "picture", text: "Why large models work.\n\nGood: explain attention, and build a small one." }), /^Drafted\./);
  const open = listOpenProposals(world);
  assert.equal(open.length, 1);
  assert.notEqual(open[0]!.id, draft.id);
  assert.equal(getProposal(world, draft.id).state, "expired");
  // Nothing is written before the user agrees.
  assert.equal(detail(id).pages.picture, null);
  accept(open[0]!.id);
  const page = detail(id).pages.picture!;
  const text = library.read(page)!.text;
  assert.match(text, /^---\n[\s\S]*?\n---\nWhy large models work\.\n\nGood: explain attention, and build a small one\.\n$/);
  assert.equal(detail(id).pages.route, null, "the other page was not asked for");
  // The yes is the user's change, kept under the draft's mark: the page offers to take it back.
  const mark = (open[0]!.steps[0]!.input as { mark: string }).mark;
  const applied = world.db.prepare("SELECT actor, summary FROM note_history WHERE json_extract(extra, '$.proposal') = ?").get(mark) as { actor: string; summary: string } | undefined;
  assert.deepEqual({ ...applied }, { actor: "user", summary: "proposal.accepted" });
  // The thread draws it under the turn that wrote it, as agreed.
  assert.deepEqual(detail(id).settled.map((one) => [one.id, one.page, one.runId]), [[open[0]!.id, "picture", again.id]]);
  // The thread's words now carry the page as it stands.
  assert.match(said(run.conversationId), /The big picture, as it stands:\nWhy large models work\./);
  // Outside a thread, a draft must name its goal.
  assert.match(await tool(ask("hm"), "goal_draft", { page: "route", text: "## One\n- a step" }), /not a goal's main thread/);
});

test("an agreed draft is not written over what the user changed in the page since it was drafted", async () => {
  const { world, library, libraryId, op, goal, ask, onThread, tool, accept } = setup("zh");
  const id = goal("Explain attention clearly by March", "Understand transformers");
  const { page } = op("goal.page", { id, which: "route" }) as { page: string };
  const run = ask("Just so", onThread(id));
  await tool(run, "goal_draft", { page: "route", text: "## Groundwork\n- Linear algebra again" });
  const [draft] = listOpenProposals(world);
  assert.ok(draft);
  const read = library.read(page)!;
  assert.ok(savePage(world, library, libraryId, { library: libraryId, id: page, base: read.fp, text: `${read.text}A line of my own.\n` }).ok);
  // The page was the subject of the draft: the core finds it changed, and accepting runs nothing.
  assert.equal(accept(draft.id).state, "stale");
  assert.match(library.read(page)!.text, /A line of my own./);
  assert.doesNotMatch(library.read(page)!.text, /Linear algebra again/);
});

test("a draft made before its page was there is not written over a page the user wrote meanwhile", async () => {
  const { world, library, libraryId, goal, ask, onThread, tool, op, accept } = setup("zh");
  const id = goal("Explain attention clearly by March", "Understand transformers");
  const run = ask("Write me a big picture", onThread(id));
  await tool(run, "goal_draft", { page: "picture", text: "To see why large models work." });
  const [draft] = listOpenProposals(world);
  assert.ok(draft);
  assert.equal((draft.steps[0]!.input as { base: string | null }).base, null);
  // Meanwhile the user makes the page and writes in it.
  const page = (op("goal.page", { id, which: "picture" }) as { page: string }).page;
  const read = library.read(page)!;
  assert.ok(savePage(world, library, libraryId, { library: libraryId, id: page, base: read.fp, text: `${read.text}A big picture of my own.\n` }).ok);
  // Agreeing writes nothing over it.
  assert.equal(accept(draft.id).state, "stale");
  assert.match(library.read(page)!.text, /A big picture of my own./);
  assert.doesNotMatch(library.read(page)!.text, /why large models work/);
});

test("a goal renamed keeps its main thread: the conversation was asked on its overview, which went with the folder", () => {
  const { op, goal, detail, ask, onThread } = setup();
  const id = goal("Explain attention clearly by March", "Transformers");
  const first = ask("where does this stand?", onThread(id));
  assert.equal(detail(id).thread, first.conversationId);

  op("goal.update", { id, name: "Attention" });
  assert.equal(detail(id).folder, "Goals/Attention");
  assert.equal(detail(id).thread, first.conversationId, "no file and no table says which conversation it is: it is found by the overview, wherever that is now");
});

test("a new goal by a deleted one's name begins with no thread and none of its conversations; the deleted one, put back, has them", () => {
  const { world, module, op, goal, detail, ask, onThread, said } = setup();
  const chats = (id: string) => (runQuery([module], world, "goal.chats", { id }) as { id: string }[]).map((one) => one.id);
  const first = goal("See the north", "Trip"), { conversationId } = ask("where to begin", onThread(first));
  const { entry } = op("goal.remove", { id: first });
  const second = goal("See the south", "Trip");
  assert.equal(detail(second).folder, "Goals/Trip");
  assert.deepEqual([detail(second).thread, chats(second)], [null, []]);
  assert.doesNotMatch(said(conversationId) ?? "", /See the south/, "nor is Zirma told of it in the old conversation");
  op("goal.remove", { id: second });
  op("goal.restore", { entry });
  assert.deepEqual([detail(first).thread, chats(first)], [conversationId, [conversationId]]);
});

/** A question asked in a goal's folder, as its page sends it: which goal, beside the page open there. */
const within = (goal: string, page: string) => ({ view: "goal.home", things: "note", open: { id: page, containerId: goal } });

test("a goal of another library by the same name begins with no thread and none of the conversations, nor are those told of it", () => {
  const { goal, detail, ask, said, chats, moveTo } = setup();
  const north = goal("See the north", "Trip"), overview = detail(north).pages.overview!;
  const { conversationId } = ask("where to begin", within(north, overview));
  assert.deepEqual([detail(north).thread, chats(north)], [conversationId, [conversationId]]);

  moveTo(mkdtempSync(join(tmpdir(), "zirma-goal-other-library-")));
  const south = goal("See the south", "Trip");
  assert.equal(detail(south).pages.overview, overview, "the same path");
  assert.deepEqual([detail(south).thread, chats(south)], [null, []]);
  assert.doesNotMatch(said(conversationId) ?? "", /See the south/);
  const begun = ask("and here?", within(south, overview));
  assert.deepEqual([detail(south).thread, chats(south)], [begun.conversationId, [begun.conversationId]]);
});

test("the notes' folder moved elsewhere, a goal in it keeps its thread and its conversations", () => {
  const { root, goal, detail, ask, chats, moveTo } = setup();
  const id = goal("See the north", "Trip"), { conversationId } = ask("where to begin", within(id, detail(id).pages.overview!));
  const moved = join(mkdtempSync(join(tmpdir(), "zirma-goal-moved-")), "Notes");
  renameSync(root, moved);
  moveTo(moved);
  assert.deepEqual([detail(id).thread, chats(id)], [conversationId, [conversationId]]);
});

test("a question on a goal's page asked while another goal was open is still among that page's goal's conversations", () => {
  const { op, goal, ask, chats } = setup();
  const trip = goal("See the north", "Trip"), other = goal("", "Podcast tool");
  const { page } = op("goal.page", { id: trip, which: "picture" }) as { page: string };
  const { conversationId } = ask("what is this?", within(other, page));
  assert.deepEqual([chats(trip), chats(other)], [[conversationId], []]);
});
