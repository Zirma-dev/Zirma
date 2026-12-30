/** The shelf of goals (docs/design/desk.md §17.1): a folder's colour, the groups it can stand in, and what
 * putting it away stops and leaves. Every library is a temporary folder of made-up goals. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, createAutomation, deleteAutomation, listAutomations, openWorld, updateAutomation, type World } from "@zirma/core";
import { invokeOp, runQuery } from "@zirma/module-kit";
import { createNotesModule, createPage, savePage } from "@zirma/module-notes";
import { createGoalsModule, GOAL_HUES, indexGoals, type GoalDetail, type GoalsKept, type GoalsSnapshot } from "../src/index.ts";

function setup(locale: "zh" | "en" = "zh") {
  const root = mkdtempSync(join(tmpdir(), "zirma-goal-shelf-test-"));
  const notes = createNotesModule({ defaultRoot: root });
  const module = createGoalsModule({ notes });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library, id: libraryId } = notes.library(world);
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [notes, module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  const snapshot = () => module.snapshot!(world) as GoalsSnapshot;
  const detail = (id: string) => runQuery([module], world, "goal.detail", { id }) as GoalDetail;
  const file = (path: string) => readFileSync(join(root, `${path}.md`), "utf8");
  /** A file put in the folder from outside (another app), read at the next look. */
  const drop = (path: string, text: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, `${path}.md`), text); };
  /** The user writes a page of theirs: made if it is not there, saved over what it says if it is. */
  const write = (page: string, text: string) => {
    const read = library.read(page);
    if (!read) createPage(world, library, { parent: page.slice(0, page.lastIndexOf("/")), title: page.slice(page.lastIndexOf("/") + 1), text });
    else assert.ok(savePage(world, library, libraryId, { library: libraryId, id: page, base: read.fp, text }).ok);
  };
  /** What is done to the shelf, in the library the notes are in now. */
  const shelf = (name: "place" | `group_${"make" | "rename" | "order" | "remove"}`, input: object) => op(`goal.${name}`, { library: notes.libraryId(world), ...input });
  return { root, world, notes, module, library, op, shelf, snapshot, detail, file, drop, write, index: () => indexGoals(world, notes) };
}

test("a folder has a colour of its own, and may be put away; both are said in its file", () => {
  const { op, snapshot, detail, file, drop, index } = setup();
  const ids = GOAL_HUES.map((_, n) => op("goal.create", { name: `Goal ${n + 1}` }).id as string);
  // Each new folder takes a colour no folder has yet; the eighth, the one fewest have.
  assert.deepEqual(snapshot().goals.map((goal) => goal.hue), [...GOAL_HUES]);
  assert.match(file("Goals/Goal 2/Goal"), /\ncolor: green\n---\n/);
  assert.equal(detail(op("goal.create", { name: "Goal 8" }).id as string).hue, "blue");
  assert.ok(snapshot().goals.every((goal) => goal.state === "active"));

  // Another colour; put away, and back.
  op("goal.update", { id: ids[1], hue: "pink" });
  assert.deepEqual(op("goal.archive", { id: ids[1] }), { stopped: 0 });
  assert.match(file("Goals/Goal 2/Goal"), /\ncolor: pink\nstate: archived\n---\n/);
  assert.deepEqual([detail(ids[1]).state, detail(ids[1]).hue], ["archived", "pink"]);
  assert.deepEqual(snapshot().goals.filter((goal) => goal.state !== "active").map((goal) => goal.id), [ids[1]]);
  assert.deepEqual(op("goal.unarchive", { id: ids[1] }), { started: 0 });
  assert.doesNotMatch(file("Goals/Goal 2/Goal"), /state:/, "on the shelf is what a file that says nothing means");
  assert.equal(detail(ids[1]).state, "active");
  assert.throws(() => op("goal.archive", { id: "gnone" }), { name: "Refused", code: "missing" });

  // What a file said before v0.11, set down or finished, is put away, and the file stays as it is until it is put back.
  // Anything else reads as nothing said.
  drop("Goals/By hand/Goal", "---\nstate: Paused\ncolor: teal\n---\nRun three times a week\n");
  drop("Goals/Finished/Goal", "---\nstate: done\n---\nOne line\n");
  drop("Goals/Odd/Goal", "---\nstate: someday\ncolor: chartreuse\n---\nOne line\n");
  index();
  const named = (name: string) => snapshot().goals.find((goal) => goal.name === name)!;
  assert.deepEqual([named("By hand").state, named("By hand").hue, named("Finished").state], ["archived", "teal", "archived"]);
  assert.match(file("Goals/By hand/Goal"), /state: Paused/);
  op("goal.unarchive", { id: named("By hand").id });
  assert.doesNotMatch(file("Goals/By hand/Goal"), /state:/);
  const odd = named("Odd");
  assert.equal(odd.state, "active");
  assert.ok((GOAL_HUES as readonly string[]).includes(odd.hue), "a colour that stays with it");
  index();
  assert.equal(named("Odd").hue, odd.hue);
});

test("groups: a name the user gave, said in the files of the folders in it; its place and an empty one are kept apart", () => {
  const { op, shelf, snapshot, file, drop, index } = setup();
  const [a, b, c] = ["Piano", "Garden", "Chess"].map((name) => op("goal.create", { name }).id as string);
  const inGroups = () => Object.fromEntries(snapshot().goals.map((goal) => [goal.name, goal.group]));
  assert.deepEqual(snapshot().groups, []);

  // Made empty, it is there; asked twice, it is one. A folder dragged to it says so in its file.
  assert.deepEqual(shelf("group_make", { name: "  To  study " }), { name: "To study" });
  shelf("group_make", { name: "To study" });
  shelf("group_make", { name: "Doing" });
  assert.deepEqual(snapshot().groups, ["To study", "Doing"]);
  assert.throws(() => shelf("group_make", { name: "  " }), { name: "Refused", code: "invalid" });
  shelf("place", { ids: [b, c, a], into: { id: b, group: "To study" } });
  shelf("place", { ids: [b, c, a], into: { id: c, group: "To study" } });
  shelf("place", { ids: [b, c, a], into: { id: a, group: "Doing" } });
  assert.match(file("Goals/Garden/Goal"), /\ngroup: To study\n/);
  assert.deepEqual([inGroups(), snapshot().goals.map((goal) => goal.name)], [{ Piano: "Doing", Garden: "To study", Chess: "To study" }, ["Garden", "Chess", "Piano"]]);

  // Another name goes for all in it, one put away too; not one that is taken. A name a file cannot say plainly is quoted.
  op("goal.archive", { id: c });
  assert.deepEqual(shelf("group_rename", { name: "To study", to: "Study: \"slowly\" now" }), { name: "Study: \"slowly\" now" });
  assert.deepEqual([snapshot().groups, inGroups()], [["Study: \"slowly\" now", "Doing"], { Piano: "Doing", Garden: "Study: \"slowly\" now", Chess: "Study: \"slowly\" now" }]);
  assert.throws(() => shelf("group_rename", { name: "Doing", to: "Study: \"slowly\" now" }), { name: "Refused", code: "invalid" });
  assert.throws(() => shelf("group_rename", { name: "None such", to: "Some" }), { name: "Refused", code: "missing" });
  shelf("group_order", { names: ["Doing"] });
  assert.deepEqual(snapshot().groups, ["Study: \"slowly\" now", "Doing"], "one named alone stays where it is");
  shelf("group_order", { names: ["Doing", "Study: \"slowly\" now", "None such"] });
  assert.deepEqual(snapshot().groups, ["Doing", "Study: \"slowly\" now"]);

  // Let go: its folders are in none. What it answers makes it again as it was.
  const gone = shelf("group_remove", { name: "Study: \"slowly\" now" }) as { at: number; goals: string[] };
  assert.deepEqual([gone, inGroups(), snapshot().groups], [{ at: 1, goals: [b, c] }, { Piano: "Doing", Garden: null, Chess: null }, ["Doing"]]);
  assert.doesNotMatch(file("Goals/Garden/Goal"), /group:/);
  shelf("group_make", { name: "Study", ...gone, at: 0 });
  assert.deepEqual([snapshot().groups, inGroups()], [["Study", "Doing"], { Piano: "Doing", Garden: "Study", Chess: "Study" }]);

  // A new folder may be made in one. One a file names by itself, as a folder brought from elsewhere does, comes last, and
  // is not there for a folder put away.
  op("goal.create", { name: "Tennis", group: "Doing" });
  assert.equal(inGroups().Tennis, "Doing");
  drop("Goals/From elsewhere/Goal", "---\ngroup: Later\n---\nOne line\n");
  drop("Goals/Put away/Goal", "---\ngroup: Before\nstate: archived\n---\nOne line\n");
  index();
  assert.deepEqual(snapshot().groups, ["Study", "Doing", "Later"]);
});

test("put away and back, a folder has the group, the workbenches and the place it had, and the automations stopped with it go on", () => {
  const { op, shelf, snapshot, world } = setup();
  const [a, b, c] = ["Piano", "Garden", "Chess"].map((name) => op("goal.create", { name }).id as string);
  shelf("place", { ids: [a, b, c], into: { id: b, group: "Studying" } });
  op("goal.bench_make", { id: b, bench: "b1", name: "Proofs", items: [{ kind: "page", page: "Goals/Garden/Plan" }, { kind: "web", url: "https://example.com/" }] });
  const every = { at: "09:00", days: [1, 2, 3, 4, 5, 6, 7] };
  const [on, off, other] = ["Find a course", "Remind", "Water plants"].map((name) => createAutomation(world, { name, goal: name, schedule: every }).id);
  updateAutomation(world, off, { enabled: false });
  for (const id of [on, off]) op("goal.attach", { id: b, part: `automation:${id}` });
  const running = () => listAutomations(world).filter((one) => one.enabled).map((one) => one.id).sort();
  const before = snapshot();

  // Only what runs on its goal stops, and it says how many; asked twice, nothing more does.
  assert.deepEqual(op("goal.archive", { id: b }), { stopped: 1 });
  assert.deepEqual(running(), [other]);
  assert.deepEqual(op("goal.archive", { id: b }), { stopped: 0 });
  // Meanwhile the others are dragged about: its place among them is kept.
  shelf("place", { ids: [c, a] });
  assert.deepEqual(snapshot().goals.map((goal) => goal.name), ["Chess", "Garden", "Piano"]);
  shelf("place", { ids: [a, c] });

  assert.deepEqual(op("goal.unarchive", { id: b }), { started: 1 });
  assert.deepEqual(running(), [on, other].sort(), "the one the user had turned off stays off");
  assert.deepEqual(snapshot(), before);

  // One turned on again by hand, and one deleted, while it was away: nothing to start.
  op("goal.archive", { id: b });
  updateAutomation(world, on, { enabled: true });
  assert.deepEqual(op("goal.unarchive", { id: b }), { started: 0 });
  op("goal.archive", { id: b });
  deleteAutomation(world, on);
  assert.deepEqual(op("goal.unarchive", { id: b }), { started: 0 });
});

test("put back, only what is still on its goal goes on; a folder that came back by its file alone has its automations again", async () => {
  const { op, world, module, file, write, snapshot } = setup();
  const [a, b] = ["Piano", "Garden"].map((name) => op("goal.create", { name }).id as string);
  const every = { at: "09:00", days: [1, 2, 3, 4, 5, 6, 7] };
  const [stays, moved, off] = ["Find a course", "Remind", "Water plants"].map((name) => createAutomation(world, { name, goal: name, schedule: every }).id);
  for (const id of [stays, moved, off]) op("goal.attach", { id: a, part: `automation:${id}` });
  const running = () => listAutomations(world).filter((one) => one.enabled).map((one) => one.id).sort();
  op("goal.archive", { id: a });
  op("goal.detach", { part: `automation:${off}` });
  op("goal.attach", { id: b, part: `automation:${moved}` });
  op("goal.archive", { id: b });
  assert.deepEqual([op("goal.unarchive", { id: a }), running()], [{ started: 1 }, [stays]], "the other's folder is still put away, and the last is on no goal");

  op("goal.archive", { id: a });
  write("Goals/Piano/Goal", file("Goals/Piano/Goal").replace("state: archived\n", ""));
  await module.sync!.run(world, {}, AbortSignal.timeout(1000));
  assert.deepEqual([snapshot().goals.find((goal) => goal.id === a)!.state, running()], ["active", [stays]]);
  // The user turns it off: nothing remembered from before turns it on again.
  updateAutomation(world, stays, { enabled: false });
  await module.sync!.run(world, {}, AbortSignal.timeout(1000));
  op("goal.archive", { id: a });
  assert.deepEqual([op("goal.unarchive", { id: a }), running()], [{ started: 0 }, []]);
});

test("a group only a file names stays when its last folder is dragged out; made again, it passes over a folder deleted since", () => {
  const { op, shelf, snapshot, drop, index } = setup();
  const a = op("goal.create", { name: "Piano" }).id as string;
  drop("Goals/Brought/Goal", "---\ngroup: Before\n---\nOne line\n");
  index();
  const brought = snapshot().goals.find((goal) => goal.name === "Brought")!.id;
  shelf("place", { ids: [a, brought], into: { id: brought, group: null } });
  assert.deepEqual(snapshot().groups, ["Before"]);
  assert.deepEqual(shelf("group_make", { name: "Studying", goals: ["gnone", a] }), { name: "Studying" });
  assert.equal(snapshot().goals.find((goal) => goal.id === a)!.group, "Studying");
});

test("what every goal has from elsewhere is read in one go, for the search", () => {
  const { op, world, module } = setup();
  const [a, b] = ["Piano", "Garden"].map((name) => op("goal.create", { name }).id as string);
  op("goal.list_add", { id: a, list: "kept", items: [{ kind: "web", url: "https://example.com/course" }] });
  const kept = runQuery([module], world, "goal.kept", {}) as GoalsKept;
  assert.deepEqual([kept[a].map((one) => one.kind === "web" && one.url), kept[b]], [["https://example.com/course"], []]);
});

test("The folders stand in the order the user put them in: placed ones first, the rest after, the oldest first", () => {
  const { op, shelf, snapshot, index } = setup();
  const order = () => snapshot().goals.map((goal) => goal.name);
  const a = op("goal.create", { name: "Piano" }).id as string;
  const b = op("goal.create", { name: "Garden" }).id as string;
  const c = op("goal.create", { name: "Chess" }).id as string;
  assert.deepEqual(order(), ["Chess", "Garden", "Piano"], "never placed: by the day they were made, then by name");
  assert.deepEqual(shelf("place", { ids: [c, a, b] }), { ok: true });
  assert.deepEqual(order(), ["Chess", "Piano", "Garden"]);
  // One made afterwards comes after the placed ones. Those a list leaves out stay where they are, and the ones it has
  // take each other's places.
  const d = op("goal.create", { name: "Tennis" }).id as string;
  assert.deepEqual(order(), ["Chess", "Piano", "Garden", "Tennis"]);
  shelf("place", { ids: [d, "no-such-goal", d] });
  assert.deepEqual(order(), ["Chess", "Piano", "Garden", "Tennis"]);
  shelf("place", { ids: [d, c, b] });
  assert.deepEqual(order(), ["Tennis", "Piano", "Chess", "Garden"]);
  // The order is the user's and in no file: reading the folders again leaves it.
  index();
  assert.deepEqual(order(), ["Tennis", "Piano", "Chess", "Garden"]);
});

test("archiving in a file stops its running automations once, restoring only those", async () => {
  const { world, op, write, file, module } = setup();
  const id = op("goal.create", { name: "Piano" }).id;
  const [on, off] = ["Study", "Read"].map((name) => createAutomation(world, { name, goal: name, schedule: { at: "09:00", days: [1] } }).id);
  updateAutomation(world, off, { enabled: false });
  for (const rule of [on, off]) op("goal.attach", { id, part: "automation:" + rule });
  const page = "Goals/Piano/Goal", before = file(page);
  const sync = () => module.sync!.run(world, {}, AbortSignal.timeout(1000));
  const running = () => listAutomations(world).filter((one) => one.enabled).map((one) => one.id);
  write(page, before.replace("---\n", "---\nstate: archived\n"));
  await sync();
  assert.deepEqual(running(), []);
  await sync();
  write(page, before);
  await sync();
  assert.deepEqual(running(), [on]);
  write(page, before.replace("---\n", "---\nstate: paused\n"));
  await sync();
  assert.deepEqual(running(), [on]);
});

test("an automation switched by hand while its folder was put away stays as it was left, turned off again too", () => {
  const { op, world } = setup();
  const id = op("goal.create", { name: "Piano" }).id;
  const [untouched, offAgain] = ["Study", "Read"].map((name) => createAutomation(world, { name, goal: name, schedule: { at: "09:00", days: [1] } }).id);
  for (const rule of [untouched, offAgain]) op("goal.attach", { id, part: `automation:${rule}` });
  const running = () => listAutomations(world).filter((one) => one.enabled).map((one) => one.id);
  assert.deepEqual(op("goal.archive", { id }), { stopped: 2 });
  updateAutomation(world, offAgain, { enabled: true });
  updateAutomation(world, offAgain, { enabled: false });
  assert.deepEqual([op("goal.unarchive", { id }), running()], [{ started: 1 }, [untouched]]);
  // Turned on by hand and put away again, it is stopped by the folder, so the folder starts it.
  updateAutomation(world, offAgain, { enabled: true });
  op("goal.archive", { id });
  assert.deepEqual(op("goal.unarchive", { id }), { started: 2 });
});

test("the shelf is one library's: what was seen in another is refused there, and an order of the folders there leaves this one's", () => {
  const { root, op, shelf, snapshot, notes, world, index } = setup();
  const [a, b, c] = ["Piano", "Garden", "Chess"].map((name) => op("goal.create", { name }).id as string);
  shelf("group_make", { name: "Work", goals: [a] });
  shelf("group_make", { name: "Empty" });
  shelf("place", { ids: [b, c, a] });
  const here = notes.libraryId(world), before = snapshot();
  assert.equal(before.library, here);
  // A copy of one folder elsewhere has its id in its file.
  const there = `${root}-copy`;
  cpSync(join(root, "Goals/Garden"), join(there, "Goals/Garden"), { recursive: true });
  op("note.library", { root: there });
  index();
  const copy = snapshot();
  assert.notEqual(copy.library, here);
  for (const [name, input] of [
    ["place", { ids: [b], into: { id: b, group: "Work" } }], ["group_make", { name: "New" }], ["group_rename", { name: "Work", to: "Play" }],
    ["group_order", { names: ["Work"] }], ["group_remove", { name: "Work" }],
  ] as const) assert.throws(() => shelf(name, { library: here, ...input }), { name: "Refused", code: "changed" }, name);
  assert.throws(() => op("goal.create", { name: "Late", group: "Empty", library: here }), { code: "changed" });
  assert.deepEqual(snapshot(), copy);
  // Folders put in order in a library of others; back here, these stand as they did, in their groups.
  op("note.library", { root: `${root}-others` });
  const others = ["Tennis", "Cooking"].map((name) => op("goal.create", { name }).id as string);
  shelf("place", { ids: others });
  assert.deepEqual(snapshot().goals.map((goal) => goal.name), ["Tennis", "Cooking"]);
  op("note.library", { root });
  index();
  const stand = ({ goals, groups }: GoalsSnapshot) => [goals.map((goal) => [goal.name, goal.group]), groups];
  assert.deepEqual(stand(snapshot()), stand(before));
});
