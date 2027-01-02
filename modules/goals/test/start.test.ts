/** How a goal begins in its main thread (docs/design/desk.md §17.3): what it is for, in the user's own words or, when those
 * are long, in a short line with their words kept under it, and changed later only on their yes; one look through their notes and links, of which nothing is the goal's until they take it; the same look by
 * the letter, for when no model answers; the to-dos that came of the talk, theirs only once they say yes; and what the
 * goal's automations came back with. Everything is made up, in a temporary folder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptProposal, CORE_MIGRATIONS, createAutomation, declineProposal, getProposal, listOpenProposals, listRunReceipts, openWorld, runAutomationNow, submitRun, withCoreContext, type World } from "@zirma/core";
import { applyStep, invokeOp, moduleTalkGuidance, runQuery, runTools } from "@zirma/module-kit";
import { createNotesModule } from "@zirma/module-notes";
import { addTodo, deleteTodo, listTodos, todoModule, updateTodo } from "@zirma/module-todo";
import { createGoalsModule, type FoundItem, type GoalDetail, type GoalHands, type GoalResult, type ItemTaken, type LinkLike } from "../src/index.ts";
import { exactWords, fitsLine } from "../src/purpose.ts";

const LINKS: LinkLike[] = [
  { url: "https://course.example.edu/zero-to-hero", title: "Networks from scratch", state: "unread", note: "the one everybody starts with", topic: "Learning/Machine learning" },
  { url: "https://blog.example.org/attention", title: "Attention in pictures", state: "seen", description: "How attention works, drawn step by step" },
  { url: "https://shop.example.com/kettle", title: "A good kettle", state: "seen", note: "it certainly pours well" },
];

function setup(locale: "zh" | "en" = "en", links: LinkLike[] = LINKS) {
  const notes = createNotesModule({ defaultRoot: mkdtempSync(join(tmpdir(), "zirma-goal-start-test-")) });
  const module = createGoalsModule({
    notes, links: () => links, todos: (world) => listTodos(world, { includeDone: true }),
    todoList: { add: (world, todo) => addTodo(world, todo).todo, mark: (world, id, status) => { updateTodo(world, { id }, { status }); }, remove: (world, id) => { deleteTodo(world, { id }); } },
  });
  const modules = [todoModule, notes, module];
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...modules.flatMap((one) => one.migrations)]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, modules, { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  const query = <T>(name: string, input: unknown) => runQuery(modules, world, name, input) as T;
  const page = (title: string, body: string, parent: string | null = null) => (op("note.create", { parent, title, body }) as { id: string }).id;
  const id = (op("goal.create", { name: locale === "zh" ? "学机器学习" : "Machine learning" }) as { id: string }).id;
  const detail = () => query<GoalDetail>("goal.detail", { id });
  const say = (words: string, conversationId?: string) => submitRun(world, {
    requestId: `ask-${++n}`, goal: words, profile: "assistant", ...(conversationId ? { conversationId } : { context: { view: "goal.home", open: { id: detail().pages.overview! }, things: "note" } }),
  }).run;
  const tool = async (run: { id: string }, name: string, params: Record<string, unknown>) => {
    const found = runTools(world, modules).find((one) => one.name === name);
    assert.ok(found, `the tool ${name}`);
    world.db.prepare("UPDATE core_runs SET state = 'running', lease_owner = 'test', lease_until = ? WHERE id = ?").run(new Date(Date.now() + 3_600_000).toISOString(), run.id);
    return withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, async () => String(await found.execute(params, new AbortController().signal)));
  };
  const receipts = (run: { id: string }, kind: string) => (listRunReceipts(world, [run.id])[run.id] ?? []).filter((event) => event.kind === kind).map((event) => event.payload);
  const accept = (proposal: string, drop?: number[]) => acceptProposal(world, proposal, (step) => { const answer = applyStep(world, modules, step) as { error?: string }; if (answer?.error) throw new Error(answer.error); }, drop ? { drop } : {});
  const told = (conversationId: string) => moduleTalkGuidance(world, modules, conversationId);
  const open = () => listTodos(world).map((todo) => todo.title);
  return { world, op, query, page, id, detail, say, tool, receipts, accept, told, open };
}

test("the user's words are copied from their message, whatever the model made of the commas", () => {
  const wrote = (...words: string[]) => ({ words: words.map((text) => ({ text, at: "2026-12-01T09:00:00.000Z" })) });
  const said = wrote("前面说过的", "想学机器学习，能自己推一遍，再从零写出来！别的不急。");
  assert.equal(exactWords(said, "能自己推一遍,再从零写出来"), "能自己推一遍，再从零写出来！");
  assert.equal(exactWords(said, "别的不急"), "别的不急。");
  assert.equal(exactWords(said, "前面说过的"), "前面说过的");
  assert.equal(exactWords(said, "能自己推两遍"), null);
  assert.equal(exactWords(said, "，。"), null);
  assert.equal(exactWords(wrote("I want to “Explain attention” by March."), "explain attention"), "Explain attention”");
  assert.equal(exactWords(wrote("😀 ship ２ apps"), "ship 2 apps"), "ship ２ apps");
  assert.equal(exactWords(null, "anything"), null);
});

test("what a goal is for is kept in the user's own words, only from its main thread, and says what stood there before", async () => {
  const { id, detail, say, tool, receipts, op, told } = setup();
  const run = say("To explain attention to a friend, by March. What do I have on it?");
  assert.match(told(run.conversationId), /This is a new goal\. The page has just asked the user/);
  assert.match(await tool(run, "goal_purpose", { words: "Understanding attention deeply" }), /not the user's own words/);
  assert.equal(detail().sentence, "");
  assert.match(await tool(run, "goal_purpose", { words: "to explain attention to a friend by March" }), /^Kept/);
  assert.equal(detail().sentence, "To explain attention to a friend, by March");
  assert.deepEqual(receipts(run, "goal.worded").map((one) => [one.goal, one.sentence, one.was]), [[id, "To explain attention to a friend, by March", { sentence: "", words: "" }]]);
  assert.equal(detail().words, "", "it is theirs: nothing more to keep");
  assert.doesNotMatch(told(run.conversationId), /This is a new goal/);
  // Taken back: as it was.
  op("goal.update", { id, sentence: "" });
  assert.equal(detail().sentence, "");
  assert.match(await tool(say("hello", undefined), "goal_look", { words: ["attention"] }), /Attention in pictures/);
});

test("a line is as wide as one row of the overview, in Chinese and in English", () => {
  assert.ok(fitsLine("机".repeat(28)) && !fitsLine("机".repeat(29)));
  assert.ok(fitsLine("m".repeat(56)) && !fitsLine("m".repeat(57)));
  assert.ok(fitsLine("") && fitsLine("三月前能讲清楚 attention"));
});

const LONG = "I want to really understand machine learning: one problem a day on practice.example.com, the maths under it as I go,\nand to have built a small model from scratch by the summer.";
const ONE = LONG.replace("\n", " ");

test("long words become a short line at the top, and are kept in full with it; taken back, both are", async () => {
  const { id, detail, say, tool, receipts, op, told, world } = setup();
  const run = say(LONG);
  // A long quote without a line, and a line as long, are turned down with what to do; nothing is written.
  assert.match(await tool(run, "goal_purpose", { words: LONG }), /Give `line` as well/);
  assert.match(await tool(run, "goal_purpose", { words: LONG, line: "To understand machine learning and to have built a small model by summer" }), /`line` is too long/);
  assert.match(await tool(run, "goal_purpose", { words: "Machine learning, understood in depth, with one model built", line: "Build a model" }), /not the user's own words/);
  assert.equal(detail().sentence, "");
  assert.match(await tool(run, "goal_purpose", { words: LONG, line: "Understand ML and build a small model by summer." }), /^Kept .*with their own words under it/);
  assert.deepEqual([detail().sentence, detail().words], ["Understand ML and build a small model by summer", ONE]);
  assert.deepEqual(receipts(run, "goal.worded").map((one) => [one.sentence, one.words, one.was]), [["Understand ML and build a small model by summer", ONE, { sentence: "", words: "" }]]);
  assert.ok(told(run.conversationId).includes(`The user's own words, which that line was made of: ${ONE}`));
  assert.deepEqual(listOpenProposals(world), []);
  // Written over by hand, the line is the user's, and their first words stay.
  op("goal.update", { id, sentence: "One small model, by summer", base: { sentence: detail().sentence } });
  assert.deepEqual([detail().sentence, detail().words], ["One small model, by summer", ONE]);
  op("goal.update", { id, sentence: "", words: "" });
  assert.deepEqual([detail().sentence, detail().words], ["", ""]);
});

test("another line, once one stands there, waits for the user's yes; a no is kept, and a line changed since is not written over", async () => {
  const { id, detail, say, tool, op, world, accept } = setup();
  const first = say("Explain attention to a friend");
  await tool(first, "goal_purpose", { words: "Explain attention to a friend" });
  const run = say("Forget the friend, I now want to pass the exam in June", first.conversationId);
  assert.match(await tool(run, "goal_purpose", { words: "I now want to pass the exam in June" }), /in place of “Explain attention to a friend” or not\. Nothing has changed, and only their press changes it/);
  assert.equal(detail().sentence, "Explain attention to a friend");
  const [offered] = listOpenProposals(world);
  assert.equal(offered.runId, run.id);
  // A second takes the first one's place.
  await tool(run, "goal_purpose", { words: "pass the exam in June" });
  const [waits, ...rest] = listOpenProposals(world);
  assert.deepEqual([waits.steps[0].preview, rest.length], ["pass the exam in June", 0]);
  assert.equal(accept(waits.id).state, "executed");
  assert.equal(detail().sentence, "pass the exam in June");
  assert.deepEqual(detail().lined.map(({ id, sentence, was, runId }) => ({ id, sentence, was, runId })), [{ id: waits.id, sentence: "pass the exam in June", was: { sentence: "Explain attention to a friend", words: "" }, runId: run.id }]);
  // Said no to: not offered again while the same line stands there.
  const later = say("or maybe only pass the mock exam", first.conversationId);
  await tool(later, "goal_purpose", { words: "only pass the mock exam" });
  declineProposal(world, listOpenProposals(world)[0].id);
  assert.match(await tool(later, "goal_purpose", { words: "only pass the mock exam" }), /already said no/);
  assert.deepEqual(listOpenProposals(world), []);
  // The user wrote another meanwhile: theirs stays.
  await tool(later, "goal_purpose", { words: "pass the mock exam" });
  op("goal.update", { id, sentence: "Teach it" });
  assert.equal(accept(listOpenProposals(world)[0].id).state, "stale");
  assert.equal(detail().sentence, "Teach it");
});

test("a line too long to be one is offered a short one, once, made of the line itself", async () => {
  const { id, detail, say, tool, op, told, world, accept } = setup();
  op("goal.update", { id, sentence: ONE });
  const run = say("What should I read first?");
  assert.match(told(run.conversationId), /too long to be read at a glance/);
  assert.match(await tool(run, "goal_purpose", { words: "I want to really understand machine learning", line: "Understand machine learning" }), /^Shown under your reply/);
  assert.doesNotMatch(told(run.conversationId), /too long to be read at a glance/, "one is waiting");
  accept(listOpenProposals(world)[0].id);
  assert.deepEqual([detail().sentence, detail().words], ["Understand machine learning", ONE], "the whole of what stood there is kept");
  // Said no to, the long one stays, also when the thread is begun anew.
  op("goal.update", { id, sentence: ONE, words: "" });
  const next = say("And then?", run.conversationId);
  await tool(next, "goal_purpose", { words: ONE, line: "Know ML" });
  declineProposal(world, listOpenProposals(world)[0].id);
  assert.doesNotMatch(told(say("Hello again").conversationId), /too long to be read at a glance/);
});

test("one look through the user's own notes and links: what fits is shown, nothing is put in, and it is not done again", async () => {
  const { id, detail, page, say, tool, receipts, op, told, query } = setup();
  const derive = page("Deriving backpropagation", "The chain rule, from the last layer back.\n"), own = page("My page", "backpropagation again\n", detail().folder);
  page("Groceries", "Eggs and flour\n");
  const run = say("To derive it by hand");
  assert.match(told(run.conversationId), /only once: goal_look/);
  const seen = await tool(run, "goal_look", { words: ["backpropagation", "machine learning", "ai", "eggs and ham"] });
  assert.match(seen, new RegExp(`- page:${derive} \\| Deriving backpropagation`));
  assert.match(seen, /- https:\/\/course\.example\.edu\/zero-to-hero \| Networks from scratch \| the one everybody starts with; in Learning\/Machine learning/);
  // "ai" is a word, not part of "certainly"; a phrase needs all of its words; the goal's own page is not news.
  assert.doesNotMatch(seen, /kettle|Groceries/);
  assert.ok(!seen.includes(own));
  assert.match(await tool(run, "goal_offer", { items: ["https://nowhere.example.com/"] }), /None of these/);
  assert.match(await tool(run, "goal_offer", { items: [`page:${derive}`, "https://course.example.edu/zero-to-hero", own, `[[${derive}]]`] }), /Shown under your reply, 2,/);
  const [offered] = receipts(run, "goal.found");
  assert.deepEqual(offered.items, [{ ref: derive, name: "Deriving backpropagation", at: "" }, { ref: "https://course.example.edu/zero-to-hero", name: "Networks from scratch", at: "course.example.edu" }] satisfies FoundItem[]);
  assert.deepEqual((query<{ kept: unknown[] }>("goal.items", { id })).kept, []);
  assert.match(told(run.conversationId), /You looked through their notes and links for it on \d{4}-\d\d-\d\d\. Do not look again/);
  // Taken by the user, it is the goal's, and is not found another time.
  op("goal.list_add", { id, list: "kept", items: [{ kind: "page", page: derive }] });
  assert.doesNotMatch(await tool(run, "goal_look", { words: ["backpropagation"] }), /Deriving/);
  assert.match(told(run.conversationId), new RegExp(`Pages it has from elsewhere in the notes:\\n  - Deriving backpropagation → \\[page:${derive}\\]`));
  // Nothing fits: that is an answer too.
  assert.match(await tool(run, "goal_offer", { items: [] }), /nothing of theirs fits/);
});

test("with no model, the goal's name and the user's words are looked for by the letter, twelve at most", () => {
  const { id, page, query, op, say, detail } = setup("zh", [
    { url: "https://course.example.edu/ml", title: "机器学习入门课", state: "unread" }, { url: "https://robots.example.com/", title: "扫地机器人怎么选", state: "seen" },
  ]);
  const derive = page("反向传播的推导", "从零写出来之前，先在纸上推一遍。\n"), about = page("机器学习笔记", "损失函数\n");
  page("买菜", "自己做饭，鸡蛋两个\n");
  for (let n = 0; n < 15; n++) page(`读书摘抄 ${n}`, "一段话\n");
  const look = (said: string) => query<FoundItem[]>("goal.look", { id, said }).map((one) => one.name);
  const found = look("能自己推一遍，再从零写出来");
  assert.deepEqual(new Set(found.slice(0, 2)), new Set(["机器学习入门课", "机器学习笔记"]));
  assert.ok(found.includes("反向传播的推导"));
  assert.ok(!found.includes("买菜") && !found.includes("扫地机器人怎么选"), found.join());
  // What was taken from the list stays in it.
  op("goal.list_add", { id, list: "kept", items: [{ kind: "page", page: about }] });
  assert.ok(look("能自己推一遍，再从零写出来").includes("机器学习笔记"));
  assert.ok(derive);
  for (let n = 0; n < 20; n++) page(`机器学习 第 ${n} 讲`, "讲义\n");
  assert.equal(look("").length, 12);
  // A goal's own pages are not found for it, nor what goals keep their own facts in.
  say("能自己推一遍");
  page("机器学习 自己的", "x\n", detail().folder);
  assert.ok(!look("").includes("机器学习 自己的") && !look("Goal Overview").some((name) => ["Goal", "Overview"].includes(name)));
});

test("to-dos that came of the talk are the user's only once they say yes, less those they left out, and can be taken back", async () => {
  const { world, id, detail, say, tool, op, accept, open } = setup();
  op("goal.attach", { id, part: `todo:${(op("todo.add", { title: "Read lecture one" }) as { id: string }).id}` });
  const run = say("what should I do first?");
  assert.match(await tool(run, "goal_next", { todos: [{ title: "Read lecture one" }] }), /has all of these already/);
  assert.match(await tool(run, "goal_next", { todos: [{ title: "An older list" }] }), /Shown under your reply, 1,/);
  assert.match(await tool(run, "goal_next", { todos: [{ title: "Read lecture one." }, { title: "Pick a data set" }, { title: "Derive the gradient", due: "2027-01-04" }, { title: "Buy a book" }] }), /Shown under your reply, 3,/);
  const [list, ...others] = listOpenProposals(world);
  assert.equal(others.length, 0, "only the newest list waits");
  assert.equal(list.quiet, true);
  assert.deepEqual(list.steps.map((step) => step.preview), ["Pick a data set", "Derive the gradient", "Buy a book"]);
  assert.deepEqual(open(), ["Read lecture one"]);
  accept(list.id, [2]);
  assert.deepEqual(new Set(open()), new Set(["Read lecture one", "Pick a data set", "Derive the gradient"]));
  assert.equal(listTodos(world).find((todo) => todo.title === "Derive the gradient")!.due, "2027-01-04");
  assert.deepEqual(detail().listed.map((one) => [one.id, one.n, one.runId]), [[list.id, 2, run.id]]);
  // One was done meanwhile: that stays.
  op("todo.complete", { id: listTodos(world).find((todo) => todo.title === "Pick a data set")!.id });
  assert.deepEqual(op("goal.next_take", { mark: (list.steps[0].input as { mark: string }).mark }), { taken: 1, kept: 1 });
  assert.deepEqual(open(), ["Read lecture one"]);
  // Said no to, the same thing may be proposed again when it is asked for.
  await tool(run, "goal_next", { todos: [{ title: "Buy a book" }] });
  world.db.prepare("UPDATE core_proposals SET state = 'declined' WHERE state = 'open'").run();
  assert.match(await tool(run, "goal_next", { todos: [{ title: "Buy a book" }] }), /Shown under your reply/);
  assert.equal(getProposal(world, list.id).state, "executed");
});

test("what an automation of the goal came back with is a line of the main thread, and Zirma is told it there", () => {
  const { world, id, op, query, say, told } = setup();
  const rule = createAutomation(world, { name: "New explanations", goal: "Look for new explanations", schedule: { at: "09:00", days: [1] } });
  createAutomation(world, { name: "Something else", goal: "Not for this", schedule: { at: "09:00", days: [1] } });
  op("goal.attach", { id, part: `automation:${rule.id}` });
  const results = () => query<GoalResult[]>("goal.results", { id });
  assert.deepEqual(results(), []);
  const thread = say("hello").conversationId;
  assert.match(told(thread), /New explanations \(automation:[^)]+\): nothing yet/);
  const end = (request: string, state: string, outcome: unknown) => {
    const run = runAutomationNow(world, rule.id, request, { profile: "automation" });
    world.db.prepare("UPDATE core_runs SET state = ?, outcome = ? WHERE id = ?").run(state, JSON.stringify(outcome), run.id);
    return run;
  };
  const first = end("a", "completed", { reply: "## **Two** new ones\n\n- [A tour](https://a.example.com)" });
  assert.deepEqual(results().map((one) => [one.id, one.title, one.conversation, one.failed, one.line]), [[first.id, "New explanations", first.conversationId, false, "Two new ones"]]);
  assert.notEqual(first.conversationId, thread, "it runs in its own conversation");
  const second = end("b", "failed", { error: "timeout" });
  assert.deepEqual(results().map((one) => [one.id, one.failed]), [[first.id, false], [second.id, true]]);
  const words = told(thread);
  assert.match(words, /last came back \d{4}-\d\d-\d\d, with:\n<result>\n## \*\*Two\*\* new ones/);
  assert.doesNotMatch(words, /Something else/);
  // One that read the user's calendar: where it is, for a tool that says who was told.
  world.db.prepare("INSERT INTO core_account_reads (conversation_id, account, first_run_id, guarded, read_at) VALUES (?, 'me@example.com', ?, 1, '2026-12-01T00:00:00.000Z')").run(first.conversationId, first.id);
  assert.match(told(thread), new RegExp(`last came back .*\\n  \\(It read an account .* read zirma://chat/${first.conversationId} `));
  assert.doesNotMatch(told(thread), /new ones/);
});

test("a move keeps the goal's own page and attached work when a user page has the old name", () => {
  const { id, op, page, detail, query } = setup();
  const todo = op("todo.add", { title: "Keep me" }).id;
  op("goal.attach", { id, part: `todo:${todo}` });
  page("目标", "A separate note", detail().folder);
  page("工作台", "Separate too", detail().folder);
  op("goal.update", { id, name: "Moved" });
  assert.deepEqual([detail().page, detail().overview], ["Goals/Moved/Goal", "Goals/Moved/Overview"]);
  assert.equal(query<{ mine: { id: string }[] }>("goal.hands", { id }).mine[0].id, todo);
});

test("undo skips work that was edited, moved, or moved back even if it is still open", async () => {
  const { world, id, say, tool, op, accept, open, detail } = setup();
  const other = op("goal.create", { name: "Other" }).id;
  await tool(say("What next?"), "goal_next", { todos: ["Edit", "Move", "Return", "Untouched"].map((title) => ({ title })) });
  const [list] = listOpenProposals(world);
  accept(list.id);
  const mark = (list.steps[0].input as { mark: string }).mark;
  const todo = (title: string) => listTodos(world).find((one) => one.title === title)!.id;
  op("todo.update", { id: todo("Edit"), patch: { title: "Revised" } });
  for (const title of ["Move", "Return"]) op("goal.attach", { id: other, part: "todo:" + todo(title) });
  op("goal.attach", { id, part: "todo:" + todo("Return") });
  assert.deepEqual(op("goal.next_take", { mark }), { taken: 1, kept: 3 });
  assert.deepEqual(open().sort(), ["Move", "Return", "Revised"]);
  assert.equal(detail().listed[0].n, 3);
  assert.equal(op("goal.next_take", { mark }).taken, 0);
});

test("manual todo creation and placement commit together, even on failure between the two", () => {
  const { op, query, world, id, open } = setup();
  world.db.exec("CREATE TRIGGER fail_put BEFORE INSERT ON core_parts BEGIN SELECT RAISE(ABORT, 'placement failed'); END");
  assert.throws(() => op("goal.todo_add", { id, title: "Read" }), /placement failed/);
  assert.deepEqual(open(), []);
  world.db.exec("DROP TRIGGER fail_put");
  const { todo } = op("goal.todo_add", { id, title: "Read" });
  assert.deepEqual(open(), ["Read"]);
  assert.equal(query<{ mine: { id: string }[] }>("goal.hands", { id }).mine[0].id, todo);
});

test("one to-do of a goal is in progress at a time: another marked takes its place, and it can be none", () => {
  const { op, query, world, id } = setup();
  const [read, write, draw] = ["Read", "Write", "Draw"].map((title) => op("goal.todo_add", { id, title }).todo as string);
  const other = op("goal.create", { name: "Other" }).id as string, far = op("goal.todo_add", { id: other, title: "Elsewhere" }).todo as string;
  const doing = (goal = id) => query<GoalHands>("goal.hands", { id: goal }).mine.filter((one) => one.doing).map((one) => one.title);
  const mark = (todo: string, on = true, goal = id) => op("goal.todo_mark", { id: goal, todo, doing: on }).doing;
  assert.deepEqual([mark(far, true, other), mark(read), doing()], [far, read, ["Read"]]);
  assert.deepEqual([mark(write), doing(), doing(other)], [write, ["Write"], ["Elsewhere"]], "one a goal, whatever another goal has");
  // Marked twice over on the Todos page, where nothing keeps them to one: the next mark does, and taking one off leaves the other.
  op("todo.update", { id: draw, patch: { status: "doing" } });
  assert.deepEqual([mark(write, false), doing()], [draw, ["Draw"]]);
  op("todo.update", { id: write, patch: { status: "doing" } });
  assert.deepEqual([mark(draw), doing()], [draw, ["Draw"]]);
  assert.deepEqual([mark(draw, false), mark(draw, false), doing()], [null, null, []]);
  // Not one of another goal's, nor one that is done: nothing changes.
  op("todo.complete", { id: read });
  for (const todo of [far, read]) assert.throws(() => mark(todo), /Not one of the goal's open todos/);
  assert.deepEqual(doing(other), ["Elsewhere"]);
  assert.equal(listTodos(world, { includeDone: true }).find((one) => one.id === read)!.status, "done");
});

test("a to-do told outright is taken back only while it is as that turn left it", async () => {
  const { id, op, say, tool, open, world } = setup();
  const other = op("goal.create", { name: "Other" }).id;
  const run = say("Note: read lecture one, buy a book, book a seat, set up the tools");
  const titles = ["Read lecture one", "Buy a book", "Book a seat", "Set up the tools"];
  for (const title of titles) await tool(run, "todo_add", { title });
  const todo = (title: string) => listTodos(world, { includeDone: true }).find((one) => one.title === title)!.id;
  for (const title of titles) await tool(run, "goal_attach", { goal: id, part: `todo:${todo(title)}` });
  const take = (title: string, by = run.id) => op("goal.told_take", { todo: todo(title), run: by }).taken;
  op("goal.attach", { id: other, part: `todo:${todo("Read lecture one")}` });
  op("todo.update", { id: todo("Buy a book"), patch: { due: "2030-11-12" } });
  op("todo.complete", { id: todo("Book a seat") });
  assert.deepEqual(titles.slice(0, 3).map((title) => take(title)), [false, false, false], "moved, changed, done: the user's as it is now");
  // Not by another turn, nor one the user put on the list themself.
  assert.equal(take("Set up the tools", say("And?", run.conversationId).id), false);
  op("todo.add", { title: "By hand" });
  assert.equal(take("By hand"), false);
  assert.deepEqual(open().sort(), ["Buy a book", "By hand", "Read lecture one", "Set up the tools"]);
  assert.equal(take("Set up the tools"), true, "put on the goal by the same turn, and nothing since");
  assert.ok(!open().includes("Set up the tools"));
  assert.deepEqual(op("goal.told_take", { todo: "gone", run: run.id }), { taken: false });
});

test("told to put a link or a note on the goal, Zirma does it at once, says so in the turn, and takes one off again saying where it stood", async () => {
  const { id, detail, page, say, tool, receipts, op, query, told } = setup();
  const lists = () => query<{ kept: Array<{ url?: string; page?: string }>; hand: unknown[] }>("goal.items", { id }), kept = () => lists().kept.map((one) => one.url ?? one.page);
  const derive = page("Deriving backpropagation", "The chain rule\n"), own = page("My page", "words\n", detail().folder);
  const run = say("Put the course and my derivation in here");
  assert.match(told(run.conversationId), /When they tell you to put a link or a note here .* do it at once with goal_attach/);
  const attach = (part: string) => tool(run, "goal_attach", { goal: id, part });
  assert.match(await attach("https://course.example.edu/zero-to-hero"), /^Put “Networks from scratch” on “Machine learning”: it is among its links now/);
  assert.match(await attach(`page:${derive}`), /^Put “Deriving backpropagation” on .* among its notes now/);
  // By an address said without its scheme, or by its path in the notes' own brackets.
  assert.match(await attach("blog.example.org/attention"), /^Put “Attention in pictures”/);
  assert.match(await attach(`[[${derive}]]`), /has “Deriving backpropagation” already/);
  assert.deepEqual(kept(), ["https://course.example.edu/zero-to-hero", derive, "https://blog.example.org/attention"]);
  assert.deepEqual(receipts(run, "goal.item_put").map((one) => [one.goal, one.folder, one.name, one.page]), ["Networks from scratch", "Deriving backpropagation", "Attention in pictures"].map((name) => [id, "Machine learning", name, detail().pages.overview]));
  // One the user has not saved, a page that is not there, and one of the goal's own: said, and nothing is written.
  assert.match(await attach("https://nowhere.example.com/"), /not among the user's links\. Save it with link_save/);
  assert.match(await attach("page:Not there"), /no such page/);
  assert.match(await attach(`page:${own}`), /in the goal's own folder/);
  assert.equal(kept().length, 3);
  // Taken off: off what is at hand too. Where it stood is in the event, and put back by that it stands there again.
  op("goal.list_add", { id, list: "hand", items: [{ kind: "page", page: derive }, { kind: "web", url: LINKS[1].url }] });
  assert.match(await tool(run, "goal_detach", { part: `page:${derive}` }), /^Took “Deriving backpropagation” off “Machine learning”\. The page itself stays/, "from the goal it was asked from");
  assert.deepEqual([kept(), lists().hand.length], [["https://course.example.edu/zero-to-hero", "https://blog.example.org/attention"], 1]);
  const [taken] = receipts(run, "goal.item_taken") as unknown as ItemTaken[];
  for (const [list, stood] of [["kept", taken.kept], ["hand", taken.hand!]] as const) op("goal.list_add", { id, list, items: [stood.item], before: stood.before });
  assert.deepEqual(kept(), ["https://course.example.edu/zero-to-hero", derive, "https://blog.example.org/attention"]);
  assert.match(await tool(run, "goal_detach", { goal: id, part: "https://nowhere.example.com/" }), /has no such link or page/);
  assert.match(await tool(say("Take it off", undefined), "goal_detach", { part: `page:${own}` }), /moved elsewhere or deleted in the notes/);
});
