/** Goals from before their pages had English names (docs/design/goals-before-merge.md §1.1): read as they are,
 * renamed once when the node starts, with everything that is kept by a page's path; and left alone where the user has a
 * page of their own by the new name. Every library is a temporary folder of made-up goals. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversationsAbout, CORE_MIGRATIONS, openWorld, submitRun, type World } from "@zirma/core";
import { invokeOp, runQuery } from "@zirma/module-kit";
import { createNotesModule, indexLibrary } from "@zirma/module-notes";
import { createGoalsModule, indexGoals, listGoals, tidyDue, type GoalDetail, type GoalItems } from "../src/index.ts";

const CHAT = { kind: "chat", id: "8f2c" } as const;
const MINUTE = 60_000;

/** A node's world before the names changed, with `files` in the library: opened with every migration but the last, its
 * goals indexed as that version did; then the node of today. */
function upgraded(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "zirma-goal-old-names-test-")), root = join(dir, "notes");
  const write = (page: string, text: string) => { mkdirSync(join(root, page, ".."), { recursive: true }); writeFileSync(join(root, `${page}.md`), text); };
  for (const [page, text] of Object.entries(files)) write(page, text);
  const notes = createNotesModule({ defaultRoot: root }), module = createGoalsModule({ notes });
  const all = [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations];
  const before = openWorld(join(dir, "world.sqlite"), all.filter((one) => one.id !== "goal:7"));
  indexLibrary(before, notes.library(before).library);
  for (const [page, text] of Object.entries(files)) {
    const id = /^zirma-goal: (\w+)$/m.exec(text)?.[1], folder = page.slice(0, page.lastIndexOf("/"));
    if (id) before.db.prepare("INSERT INTO goal_goals (id, folder, name, sentence, goal_page) VALUES (?, ?, ?, '', ?)").run(id, folder, folder.slice(folder.indexOf("/") + 1), page);
  }
  before.db.close();
  const world: World = openWorld(join(dir, "world.sqlite"), all);
  t.after(() => { world.db.close(); rmSync(dir, { recursive: true, force: true }); });
  let n = 0;
  return {
    world, notes, write,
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
