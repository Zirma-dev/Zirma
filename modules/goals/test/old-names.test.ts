/** Goals from before their pages had English names (docs/design/goals-before-merge.md §1.1): read as they are,
 * renamed once when the node starts, with everything that is kept by a page's path; and left alone where the user has a
 * page of their own by the new name. And a world that has only run the migrations the production app has (goal:1 to
 * goal:3): brought to today's in one go, with nothing of a goal lost. Every library is a temporary folder of made-up
 * goals. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversationsAbout, CORE_MIGRATIONS, openWorld, submitRun, type World } from "@zirma/core";
import { invokeOp, runQuery } from "@zirma/module-kit";
import { createNotesModule, indexLibrary } from "@zirma/module-notes";
import { createGoalsModule, indexGoals, listGoals, tidyDue, type GoalDetail, type GoalItems } from "../src/index.ts";

const CHAT = { kind: "chat", id: "8f2c" } as const;
const MINUTE = 60_000;

/** A node's world before the names changed, with `files` in the library: opened with the migrations there were then
 * (`ran`), its goals indexed as that version did; then, after what happened while it was shut (`meanwhile`), the node of
 * today. */
function upgraded(t: TestContext, files: Record<string, string>, { ran = (id) => id !== "goal:7", before: then, meanwhile }: {
  ran?(migration: string): boolean;
  before?(world: World): void;
  meanwhile?(root: string): void;
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "zirma-goal-old-names-test-")), root = join(dir, "notes");
  const write = (page: string, text: string) => { mkdirSync(join(root, page, ".."), { recursive: true }); writeFileSync(join(root, `${page}.md`), text); };
  for (const [page, text] of Object.entries(files)) write(page, text);
  const notes = createNotesModule({ defaultRoot: root }), module = createGoalsModule({ notes });
  const all = [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations];
  const before = openWorld(join(dir, "world.sqlite"), all.filter((one) => ran(one.id)));
  indexLibrary(before, notes.library(before).library);
  for (const [page, text] of Object.entries(files)) {
    const id = /^zirma-goal: (\w+)$/m.exec(text)?.[1], folder = page.slice(0, page.lastIndexOf("/"));
    if (id) before.db.prepare("INSERT INTO goal_goals (id, folder, name, sentence, goal_page) VALUES (?, ?, ?, '', ?)").run(id, folder, folder.slice(folder.indexOf("/") + 1), page);
  }
  then?.(before);
  before.db.close();
  meanwhile?.(root);
  const world: World = openWorld(join(dir, "world.sqlite"), all);
  t.after(() => { world.db.close(); rmSync(dir, { recursive: true, force: true }); });
  let n = 0;
  return {
    world, notes, module, root, write,
    /** The node starts, with the notes' index as it was left. */
    start: () => { module.start!({ world } as Parameters<NonNullable<typeof module.start>>[0]); },
    op,
    has: (page: string) => existsSync(join(root, `${page}.md`)),
    file: (page: string) => readFileSync(join(root, `${page}.md`), "utf8"),
    detail: (id: string) => runQuery([module], world, "goal.detail", { id }) as GoalDetail,
    items: (id: string) => runQuery([module], world, "goal.items", { id }) as GoalItems,
    due: () => world.db.prepare("SELECT goal FROM goal_old_names").all().map((row) => row.goal),
  };
  function op(name: string, input: unknown) { return invokeOp(world, [notes, module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>; }
}

const bench = (id: string, page: string) => `---\nzirma-bench: ${id}\ncreated: 2026-12-20\n---\n\`\`\`zirma\nwidget: links\n- ${page}\n- https://example.com/\n\`\`\`\n`;
const OLD = {
  "目标/日语/目标": "---\nzirma-goal: g1\ncreated: 2026-12-01\n---\n能看懂工作邮件\n\n## 我为什么要它\n\n工作要用。\n",
  "目标/日语/工作台": "---\ncreated: 2026-12-01\nbenches: b1\n---\n\n```zirma\nwidget: links\n- zirma://chat/8f2c\n- 目标/日语/计划.md | pin\n```\n",
  "目标/日语/工作台/推一遍": bench("b1", "目标/日语/计划.md"),
  "目标/日语/计划": "## 第一步\n",
  "目标/日语/世界观": "它是什么。\n",
  "目标/日语/近况": "---\nzirma-tidied: 2026-12-20T10:00:00.000Z\n---\n上次：读到第三课。\n",
  "目标/日语/生词": "看 [[目标/日语/计划]]。\n",
};

test("a folder of before gets the names of today when the node starts, and what is kept by its pages' paths follows", (t) => {
  const { world, start, has, file, detail, items, due } = upgraded(t, OLD);
  assert.deepEqual(due(), ["g1"]);
  const asked = submitRun(world, { requestId: "ask", goal: "先做什么", profile: "assistant", context: { view: "goal.home", things: "note", open: { id: "目标/日语/工作台" } } }).run;
  start();
  assert.deepEqual(detail("g1").pages, { folder: "目标/日语", goal: "目标/日语/Goal", picture: "目标/日语/Big picture", route: "目标/日语/Plan", overview: "目标/日语/Overview" });
  assert.deepEqual([detail("g1").name, detail("g1").why], ["日语", "工作要用。"], "the goal's own name and words are the user's");
  assert.ok(has("目标/日语/Now") && has("目标/日语/生词"));
  for (const name of ["目标", "工作台", "工作台/推一遍", "计划", "世界观", "近况"]) assert.ok(!has(`目标/日语/${name}`), name);
  // The workbench went with the overview, and what is on it and on the goal's lists is found where it is now.
  assert.deepEqual(listGoals(world)[0].benches.map((one) => [one.id, one.page, one.items[0]]), [["b1", "目标/日语/Overview/推一遍", { kind: "page", page: "目标/日语/Plan" }]]);
  assert.deepEqual(items("g1"), { kept: [CHAT], hand: [{ kind: "page", page: "目标/日语/Plan" }] });
  assert.match(file("目标/日语/生词"), /\[\[目标\/日语\/Plan\]\]/);
  // The main thread is the one asked on the overview, by its new path.
  assert.equal(conversationsAbout(world, "note", "目标/日语/Overview", { hows: ["asked"], limit: 1 })[0]?.id, asked.conversationId);
  assert.equal(detail("g1").thread, asked.conversationId);
  // No history entry says the user did it, and it is no news to tidy the goal for.
  const by = world.db.prepare("SELECT DISTINCT actor FROM note_history WHERE kind = 'rename'").all().map((row) => row.actor);
  assert.equal(by.length, 1);
  assert.notEqual(by[0], "user");
});

test("renamed once: a page the user calls by an old name afterwards is theirs", (t) => {
  const { world, notes, start, has, detail, op, due } = upgraded(t, OLD);
  start();
  assert.deepEqual(due(), []);
  op("note.create", { parent: "目标/日语", title: "工作台" });
  op("note.create", { parent: "目标/日语", title: "计划" });
  op("note.create", { parent: "目标/日语", title: "目标" });
  indexGoals(world, notes);
  start();
  assert.ok(has("目标/日语/工作台") && has("目标/日语/计划") && has("目标/日语/目标"));
  assert.deepEqual([detail("g1").page, detail("g1").pages.overview, detail("g1").pages.route], ["目标/日语/Goal", "目标/日语/Overview", "目标/日语/Plan"], "nor is it taken for the goal's");
});

test("where the user has a page of their own by the new name, the old one keeps its name and is still read", (t) => {
  const { start, has, file, detail, items } = upgraded(t, { ...OLD, "目标/日语/Overview": "我自己写的概览。\n" });
  start();
  assert.equal(detail("g1").pages.overview, "目标/日语/工作台");
  assert.equal(file("目标/日语/Overview"), "我自己写的概览。\n");
  assert.ok(has("目标/日语/Plan") && has("目标/日语/Goal"), "what has its name free is renamed");
  assert.deepEqual(items("g1").kept, [CHAT]);
});

test("a page of the user's own by another of the old names stays theirs, and is not taken for the goal's once that one is renamed", (t) => {
  const mine = "我自己这一周的安排。\n";
  const { "目标/日语/计划": plan, ...rest } = OLD;
  const { world, notes, start, has, file, detail } = upgraded(t, { ...rest, "目标/日语/路线": plan, "目标/日语/计划": mine, "目标/日语/近况": mine }, {
    before: ({ db }) => { db.prepare("UPDATE goal_goals SET route_page = '目标/日语/路线' WHERE id = 'g1'").run(); },
  });
  start();
  assert.equal(detail("g1").pages.route, "目标/日语/Plan");
  assert.deepEqual([file("目标/日语/Plan"), file("目标/日语/计划")], [plan, mine]);
  assert.ok(has("目标/日语/近况") && !has("目标/日语/Now"), "nor is their page called as Zirma's note");
  indexGoals(world, notes);
  assert.equal(detail("g1").pages.route, "目标/日语/Plan", "and at every look after");
});

test("links by a name alone still lead where they led, though several folders have a page of that name now", (t) => {
  const { start, file } = upgraded(t, { ...OLD, "目标/跑步/目标": "---\nzirma-goal: g2\n---\n跑完十公里\n", "目标/跑步/路线": "先慢跑。\n",
    "Work/Plan": "Mine\n", "Work/Overview": "Mine\n", "Start": "[[Plan]] and [[Overview|the overview]], then [[计划#第一步]].\n" });
  start();
  assert.equal(file("Start"), "[[Work/Plan]] and [[Work/Overview|the overview]], then [[目标/日语/Plan#第一步]].\n");
});

test("a notes folder that is away at the first start (a drive not connected) keeps its turn", (t) => {
  const { root, start, detail, due } = upgraded(t, OLD, {
    before: ({ db }) => { db.exec("UPDATE note_library SET root = root || '-drive'"); },
    meanwhile: (root) => renameSync(root, `${root}-away`),
  });
  start();
  assert.deepEqual(due(), ["g1"]);
  renameSync(`${root}-away`, `${root}-drive`);
  start();
  assert.deepEqual([due(), detail("g1").pages.route], [[], "目标/日语/Plan"]);
});

test("one that fails is left whole, and has its turn at the next start; the others are renamed", (t) => {
  const { world, start, has, detail, due } = upgraded(t, { ...OLD, "Goals/Running/Goal": "---\nzirma-goal: g3\n---\nThree times a week\n", "Goals/Running/Workbench": "---\ncreated: 2026-12-01\n---\n" });
  world.db.exec("CREATE TRIGGER stop BEFORE INSERT ON note_history WHEN NEW.kind = 'rename' AND NEW.page = '目标/日语/Overview' BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
  start();
  for (const page of Object.keys(OLD)) assert.ok(has(page), `${page} is where it was`);
  assert.deepEqual([due(), detail("g1").pages.overview, detail("g3").pages.overview], [["g1"], "目标/日语/工作台", "Goals/Running/Overview"]);
  world.db.exec("DROP TRIGGER stop");
  start();
  assert.deepEqual([due(), detail("g1").pages.overview], [[], "目标/日语/Overview"]);
});

test("renaming is not something happening to a goal: none is tidied for it", (t) => {
  const { world, notes, start } = upgraded(t, OLD);
  start();
  const { library } = notes.library(world);
  assert.equal(tidyDue(world, { now: Date.now() + 6 * MINUTE } as Parameters<typeof tidyDue>[1], { notes, library, lang: "zh" }), null);
});

/** What a goal had in the production app: the pages of before, a goal put away, and nothing of workbenches. */
const PRODUCTION = {
  "目标/日语/目标": "---\nzirma-goal: g1\ncreated: 2026-12-01\ndeadline: 2027-06-30\n---\n能看懂工作邮件\n\n## 我为什么要它\n\n工作要用。\n",
  "目标/日语/计划": "## 第一步\n\n- [ ] 背五十音\n",
  "目标/日语/生词": "看 [[目标/日语/计划]]。\n",
  "目标/跑步/目标": "---\nzirma-goal: g2\ncreated: 2026-12-02\nstate: paused\n---\n跑完十公里\n",
};
const production = {
  ran: (id: string) => !/^goal:([4-9]|\d\d)/.test(id),
  before({ db }: World) {
    db.prepare("UPDATE goal_goals SET state = 'paused', hue = 'green' WHERE id = 'g2'").run();
    db.prepare("INSERT INTO goal_steps (goal, step, done_at) VALUES ('g1', '背五十音', '2026-12-03')").run();
    // One tidied and come off, one whose run was under way when the app was shut.
    const tidied = db.prepare("INSERT INTO goal_tidy (goal, seq, at, day, runs, run, run_seq, run_at, note_fp) VALUES (?, ?, ?, '2026-12-05', 1, ?, ?, ?, 'fp')");
    tidied.run("g1", 7, "2026-12-05T10:00:00.000Z", null, null, null);
    tidied.run("g2", 0, null, "lost", 3, "2026-12-05T11:00:00.000Z");
    // The order they were dragged into, which is in no file.
    db.exec("INSERT INTO goal_places (id, place) VALUES ('g2', 0), ('g1', 1)");
  },
};

for (const [how, folder, meanwhile] of [
  ["as it was left", "目标/日语", undefined],
  ["with a folder moved while the app was shut", "目标/日本語", (root: string) => renameSync(join(root, "目标/日语"), join(root, "目标/日本語"))],
] as const) test(`a world of the production app, ${how}: every goal is there with its words, its place and its pages, and can be worked on`, (t) => {
  const { world, notes, module, root, start, op, has, file, detail, items, due } = upgraded(t, PRODUCTION, { ...production, meanwhile });
  const ran = world.db.prepare("SELECT id FROM world_migrations WHERE id LIKE 'goal:%' ORDER BY id").all().map((row) => row.id);
  assert.deepEqual(ran, module.migrations.map((one) => one.id).sort(), "every migration, once");
  start();
  indexLibrary(world, notes.library(world).library);
  indexGoals(world, notes);
  const whole = () => {
    assert.deepEqual([world.db.prepare("PRAGMA integrity_check").get()!.integrity_check, world.db.prepare("PRAGMA foreign_key_check").all()], ["ok", []]);
    assert.deepEqual(listGoals(world).map((one) => [one.id, one.folder, one.state]), [["g2", "目标/跑步", "archived"], ["g1", folder, "active"]], "in the user's order, one of them put away");
    assert.deepEqual([detail("g1").sentence, detail("g1").why, detail("g1").deadline], ["能看懂工作邮件", "工作要用。", "2027-06-30"]);
    assert.deepEqual([detail("g1").pages.goal, detail("g1").pages.route], [`${folder}/Goal`, `${folder}/Plan`]);
    assert.equal(file(`${folder}/Plan`), PRODUCTION["目标/日语/计划"], "the plan's words are untouched");
    assert.ok(has(`${folder}/生词`) && !has(`${folder}/目标`) && !has(`${folder}/计划`));
    assert.deepEqual(due(), [], "each was renamed");
  };
  whole();
  assert.deepEqual([listGoals(world)[1].benches, items("g1")], [[], { kept: [], hand: [] }]);
  // What was tidied is not tidied for that again: how far it had read went over; the run that was lost ended nothing.
  assert.deepEqual(world.db.prepare("SELECT seq, at FROM goal_tidy_given ORDER BY at").all().map((row) => ({ ...row })), [{ seq: 7, at: "2026-12-05T10:00:00.000Z" }, { seq: 3, at: "2026-12-05T11:00:00.000Z" }]);

  // Started again, nothing is done a second time.
  const files = () => [`${folder}/Goal`, `${folder}/Plan`, `${folder}/生词`, "目标/跑步/Goal"].map(file);
  const were = files();
  start();
  whole();
  assert.deepEqual(files(), were);

  // And it is worked on: its words, a workbench on two of its pages, a group on the shelf.
  op("goal.update", { id: "g1", why: "也想看书。" });
  op("goal.bench_make", { id: "g1", bench: "b1", name: "背词", items: [{ kind: "page", page: `${folder}/生词` }, { kind: "page", page: `${folder}/Plan` }] });
  op("goal.group_make", { library: notes.libraryId(world), name: "Languages", goals: ["g1"] });
  const after = listGoals(world).find((one) => one.id === "g1")!;
  assert.deepEqual([detail("g1").why, after.benches.map((one) => one.name), after.group], ["也想看书。", ["背词"], "Languages"]);
  assert.ok(existsSync(join(root, `${folder}/Overview/背词.md`)));
});
