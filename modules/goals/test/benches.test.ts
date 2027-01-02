/** A goal's workbenches as pages under its overview, each a name for two things, and the goal's own two lists on the overview
 * (docs/design/desk.md §17.4, §17.7, §17.8): changed one thing at a time; read back from the files alone, whatever
 * another app did to them; and kept out of what lists the goal's pages.
 * Every library is a temporary folder of made-up goals. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld, type World } from "@zirma/core";
import { invokeOp, Refused, runQuery } from "@zirma/module-kit";
import { createNotesModule } from "@zirma/module-notes";
import { createGoalsModule, readingOf, indexGoals, type BenchItem, type GoalBench, type GoalItems, type GoalsSnapshot } from "../src/index.ts";

function setup(locale: "zh" | "en" = "zh") {
  const root = mkdtempSync(join(tmpdir(), "zirma-goal-benches-test-"));
  const notes = createNotesModule({ defaultRoot: root });
  const module = createGoalsModule({ notes });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library } = notes.library(world);
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [notes, module], { op: name, requestId: `r${++n}`, input }).result as { id: string; benches: GoalBench[] };
  const goal = op("goal.create", { name: "Learn machine learning" }).id;
  const folder = "Goals/Learn machine learning";
  const benches = () => (module.snapshot!(world) as GoalsSnapshot).goals.find((one) => one.id === goal)!.benches;
  return {
    root, world, notes, module, library, op, goal, folder, benches,
    names: () => benches().map((bench) => bench.name),
    items: (bench: string) => benches().find((one) => one.id === bench)!.items,
    things: () => runQuery([module], world, "goal.items", { id: goal }) as GoalItems,
    path: (page: string) => join(root, `${page}.md`),
    file: (page: string) => readFileSync(join(root, `${page}.md`), "utf8"),
    page: (title: string) => { op("note.create", { parent: folder, title }); return `${folder}/${title}`; },
    index: () => indexGoals(world, notes),
  };
}

test("a bench is a page under the overview: what is on it and its place are in the files, and nowhere else", () => {
  const { op, goal, folder, benches, items, things, file, page, world, index } = setup();
  page("Backpropagation");
  const on: BenchItem[] = [{ kind: "chat", id: "8f2c" }, { kind: "web", url: "https://course.example.edu/lecture-9?a=1#p" }];
  const made = op("goal.bench_make", { id: goal, bench: "b1", name: "Derive backpropagation", items: on });
  assert.deepEqual(made.benches, [{ id: "b1", name: "Derive backpropagation", archived: false, items: on, page: `${folder}/Overview/Derive backpropagation` }]);
  assert.match(file(`${folder}/Overview/Derive backpropagation`), /^---\nzirma-bench: b1\ncreated: \d{4}-\d\d-\d\d\n---\n```zirma\nwidget: links\n- zirma:\/\/chat\/8f2c\n- https:\/\/course\.example\.edu\/lecture-9\?a=1#p\n```\n$/);
  assert.match(file(`${folder}/Overview`), /^---\n(?:.*\n)*?benches: b1\n---\n\n```zirma\nwidget: links\n- zirma/);
  assert.deepEqual(items("b1"), on);
  // What is on it is the goal's too: what is not in its folder is on its own list.
  assert.deepEqual(things(), { kept: on, hand: [] });
  // The index thrown away and built again from the files says the same.
  world.db.prepare("DELETE FROM goal_goals").run();
  index();
  assert.deepEqual(benches(), made.benches);
  // Asked again after an answer that never arrived: still one.
  assert.deepEqual(op("goal.bench_make", { id: goal, bench: "b1", name: "Derive backpropagation", items: on }).benches, made.benches);
});

test("two of a name, a name no file can have, one with quotes, and none: each shows as the user wrote it", () => {
  const { op, goal, folder, names, benches } = setup();
  const said = ["Same name", "Same name", "A/B: which?", "say “\"fine\"”\\n", "???", ""];
  said.forEach((name, at) => op("goal.bench_make", { id: goal, bench: `b${at}`, name }));
  assert.deepEqual(names(), ["Same name", "Same name", "A/B: which?", "say “\"fine\"”\\n", "???", "Workbench"]);
  assert.equal(new Set(benches().map((bench) => bench.page)).size, said.length);
  assert.equal(benches()[1].page, `${folder}/Overview/Same name 2`);
  // One whose name no file can have is in a page called what it is.
  assert.equal(benches()[4].page, `${folder}/Overview/Workbench`);
  // Given the name its page has already, or one like it: the page is not moved about for nothing.
  op("goal.bench_change", { id: goal, bench: "b1", name: "Same name 2" });
  assert.deepEqual([names()[1], benches()[1].page], ["Same name 2", `${folder}/Overview/Same name 2`]);
  op("goal.bench_change", { id: goal, bench: "b1", name: "Same name" });
  assert.deepEqual([names()[1], benches()[1].page], ["Same name", `${folder}/Overview/Same name 2`]);
});

test("renamed, archived and put in order: the id and what is on it stay", () => {
  const { op, goal, folder, names, benches, items, root } = setup("en");
  for (const [id, name] of [["a", "One"], ["b", "Two"], ["c", "Three"]]) op("goal.bench_make", { id: goal, bench: id, name, items: [{ kind: "chat", id: `talk-${id}` }] });
  assert.deepEqual(op("goal.bench_order", { id: goal, benches: ["c", "nobody", "a"] }).benches.map((bench) => bench.id), ["c", "a", "b"]);
  op("goal.bench_change", { id: goal, bench: "a", name: "one", archived: true });
  assert.deepEqual(benches()[1], { id: "a", name: "one", archived: true, items: [{ kind: "chat", id: "talk-a" }], page: `${folder}/Overview/One` }, "only its capitals changed: the file stays");
  assert.deepEqual(readdirSync(join(root, folder, "Overview")).sort(), ["One.md", "Three.md", "Two.md"]);
  op("goal.bench_change", { id: goal, bench: "a", archived: false });
  assert.deepEqual([benches()[1].archived, items("a")], [false, [{ kind: "chat", id: "talk-a" }]]);
  // Renamed in the Finder: the file's name is the name, the order holds by the id.
  op("goal.bench_change", { id: goal, bench: "b", name: "Two: again" });
  renameSync(join(root, folder, "Overview", "Two again.md"), join(root, folder, "Overview", "Elsewhere.md"));
  op("goal.bench_change", { id: goal, bench: "c", archived: false });
  assert.deepEqual(names(), ["Three", "one", "Elsewhere"]);
  assert.throws(() => op("goal.bench_change", { id: goal, bench: "gone", name: "x" }), (error: unknown) => error instanceof Refused && error.code === "missing");
});

test("a side of a bench changed: it holds exactly the new two, and what it held stays the goal's", () => {
  const { op, goal, folder, items, things, path, file, page, notes, world } = setup();
  const a = page("Alpha"), b = page("Beta");
  op("note.create", { parent: null, title: "Elsewhere" });
  const [A, B, far, site]: BenchItem[] = [{ kind: "page", page: a }, { kind: "page", page: b }, { kind: "page", page: "Elsewhere" }, { kind: "web", url: "https://example.org/x" }];
  op("goal.bench_make", { id: goal, bench: "one", name: "One", items: [A, site] });
  // Another app adds words of its own, a row by the page's path in the folder, and one that leads nowhere.
  writeFileSync(path(`${folder}/Overview/One`), `${file(`${folder}/Overview/One`).replace("widget: links\n", "widget: links\n- Beta.md\n- mailto:someone\n")}\nLeave this line alone.\n`);
  op("goal.bench_hold", { id: goal, bench: "one", items: [far, A] });
  assert.deepEqual(items("one"), [far, A], "left and right as they were given");
  assert.deepEqual(things().kept, [site, far], "the one it no longer has is still the thing's, and the one new to the thing is too");
  assert.match(file(`${folder}/Overview/One`), /- mailto:someone\n```[\s\S]*Leave this line alone./);
  // Taken back: the two before, and nothing of the goal's gone or twice.
  op("goal.bench_hold", { id: goal, bench: "one", items: [A, { kind: "web", url: "https://example.org/x/../x" }] });
  assert.deepEqual([items("one")[0], things().kept], [A, [site, far]], "the same address written another way is the one it has");
  op("goal.bench_hold", { id: goal, bench: "one", items: [B, { kind: "chat", id: "main" }] });
  assert.deepEqual([items("one"), things().kept], [[B, { kind: "chat", id: "main" }], [site, far]], "the main thread is no thing of a list");
  assert.match(file(`${folder}/Overview/One`), /- zirma:\/\/chat\/main\n/);
  // A page renamed, and the goal itself renamed: the bench still leads there.
  notes.move(world, { id: b, title: "Beta two" });
  op("goal.update", { id: goal, name: "Machine learning" });
  assert.deepEqual(items("one")[0], { kind: "page", page: "Goals/Machine learning/Beta two" });
});

test("one another app wrote more than two on: its first two are on it, and the rest is the goal's before it goes, halfway through too", () => {
  const { op, goal, folder, items, things, path, file, page, notes, world } = setup();
  const a = page("Alpha");
  op("note.create", { parent: null, title: "Elsewhere" });
  const all: BenchItem[] = [{ kind: "page", page: a }, { kind: "web", url: "https://example.org/1" }, { kind: "page", page: "Elsewhere" }, { kind: "chat", id: "c1" }, { kind: "web", url: "https://example.org/2", name: "The second" }];
  op("goal.bench_make", { id: goal, bench: "old", name: "Old" });
  const at = path(`${folder}/Overview/Old`);
  writeFileSync(at, file(`${folder}/Overview/Old`).replace("widget: links\n", "widget: links\n- Alpha.md\n- https://example.org/1\n- Elsewhere.md\n- zirma://chat/c1\n- The second | https://example.org/2\n"));
  assert.deepEqual([op("goal.bench_change", { id: goal, bench: "old", archived: false }) && items("old"), things().kept], [all.slice(0, 2), []]);
  const two = [all[4], all[0]];
  const overview = path(`${folder}/Overview`), before = [readFileSync(overview, "utf8"), readFileSync(at, "utf8")];
  // Stopped as the bench is about to be written: neither page is changed.
  const save = notes.save;
  notes.save = (w, input) => { if (input.id.endsWith("/Old")) throw new Error("the power went"); return save(w, input); };
  assert.throws(() => op("goal.bench_hold", { id: goal, bench: "old", items: two }), /the power went/);
  notes.save = save;
  assert.deepEqual([readFileSync(overview, "utf8"), readFileSync(at, "utf8")], before);
  // Stopped between the two files: the goal has it all, and the bench still says what it said.
  op("goal.list_add", { id: goal, list: "kept", items: all.slice(1, 3) });
  // Done again: all of it, and nothing twice.
  op("goal.bench_hold", { id: goal, bench: "old", items: two });
  assert.deepEqual(items("old"), two);
  assert.deepEqual(things(), { kept: all.slice(1), hand: [] });
  op("goal.bench_hold", { id: goal, bench: "old", items: two });
  assert.deepEqual(things().kept.length, 4);
  assert.equal(world.db.prepare("SELECT count(*) AS n FROM note_pages WHERE id = ?").get(a)!.n, 1);
});

test("a bench whose page is in another's folder is one of them all; one copied in the Finder gets an id of its own; a page of the user's there is a page", () => {
  const { op, goal, folder, benches, path, file, root, index } = setup();
  op("goal.bench_make", { id: goal, bench: "up", name: "Upper" });
  op("goal.bench_make", { id: goal, bench: "low", name: "Lower" });
  const bench = join(root, folder, "Overview");
  mkdirSync(join(bench, "Upper"));
  renameSync(path(`${folder}/Overview/Lower`), join(bench, "Upper", "Lower.md"));
  writeFileSync(join(bench, "Upper", "Lower copy.md"), file(`${folder}/Overview/Upper/Lower`));
  writeFileSync(join(bench, "Jotted.md"), "A page of my own\n");
  index();
  const [up, low, copy, ...more] = benches();
  assert.deepEqual([up.id, low.id, low.page], ["up", "low", `${folder}/Overview/Upper/Lower`]);
  assert.deepEqual([copy.name, more], ["Lower copy", []]);
  assert.notEqual(copy.id, "low");
  index();
  assert.equal(benches()[2].id, copy.id, "the id it was given is kept in its page");
});

test("Zirma's reading of the goal lists no bench among the pages; a folder whose overview was deleted gets one with the next bench", () => {
  const { op, goal, folder, world, library, page, benches, path } = setup();
  page("Notes");
  op("goal.bench_make", { id: goal, bench: "one", name: "One" });
  assert.deepEqual(readingOf(world, { library }, goal).pages.filter((one) => one.includes("/Overview")), []);
  rmSync(path(`${folder}/Overview`));
  op("goal.bench_make", { id: goal, bench: "two", name: "Two" });
  assert.ok(existsSync(path(`${folder}/Overview`)));
  assert.deepEqual(benches().map((bench) => bench.id), ["one", "two"]);
});

test("a bench let go: only the name goes, a bench of before kept under it stays, and it can be put back", () => {
  const { op, goal, folder, benches, page, path, root, file, world, index } = setup();
  const a = page("Alpha");
  op("goal.bench_make", { id: goal, bench: "up", name: "Upper", items: [{ kind: "page", page: a }, { kind: "web", url: "https://example.org" }] });
  op("goal.bench_make", { id: goal, bench: "low", name: "Same name", items: [{ kind: "page", page: a }] });
  op("goal.bench_make", { id: goal, bench: "last", name: "Same name" });
  mkdirSync(join(root, folder, "Overview", "Upper"));
  renameSync(path(`${folder}/Overview/Same name`), join(root, folder, "Overview", "Upper", "Same name.md"));
  op("note.create", { parent: `${folder}/Overview/Upper`, title: "Jotted" });
  index();
  renameSync(path(`${folder}/Overview/Same name 2`), path(`${folder}/Overview/Same name`));
  const { entry, benches: left } = op("goal.bench_remove", { id: goal, bench: "up" }) as unknown as { entry: string; benches: GoalBench[] };
  assert.deepEqual(left.map((bench) => [bench.id, bench.name, bench.page]), [["low", "Same name", `${folder}/Overview/Same name 2`], ["last", "Same name", `${folder}/Overview/Same name`]]);
  assert.ok(existsSync(path(`${folder}/Overview/Jotted`)), "a page of the user's there stays too");
  assert.equal(world.db.prepare("SELECT count(*) AS n FROM note_pages WHERE id = ?").get(a)!.n, 1, "the note itself stays");
  op("goal.bench_restore", { id: goal, entry });
  assert.deepEqual(benches().map((bench) => bench.id), ["up", "low", "last"], "back in its place");
  assert.deepEqual(benches()[0].items, [{ kind: "page", page: a }, { kind: "web", url: "https://example.org" }]);
  assert.match(file(`${folder}/Overview`), /\nbenches: "up, low, last"\n/);
});

test("the overview's list as it was before: pages of the folder are at hand, web pages and pages from elsewhere are the goal's, pinned ones at hand too (§17.8)", () => {
  const { op, goal, folder, things, path, file, page } = setup();
  const a = page("Alpha"), overview = path(`${folder}/Overview`);
  op("note.create", { parent: null, title: "Elsewhere" });
  const written = "\nA line I wrote.\n\n```zirma\nwidget: links\n- https://a.example.org\n- Problems | https://b.example.org | pin\n- Alpha.md\n- Elsewhere.md | pin\n- https://found.example.org | found | It is about this\n- zirma://chat/c1\n```\n";
  writeFileSync(overview, readFileSync(overview, "utf8") + written);
  const [A, B, one, far, talk]: BenchItem[] = [{ kind: "web", url: "https://a.example.org" }, { kind: "web", url: "https://b.example.org", name: "Problems" }, { kind: "page", page: a }, { kind: "page", page: "Elsewhere" }, { kind: "chat", id: "c1" }];
  assert.deepEqual(things(), { kept: [A, B, far, talk], hand: [B, one, far] });
  assert.ok(file(`${folder}/Overview`).endsWith(written), "reading it writes nothing");
  // No longer at hand: a page of the folder needs no row, the others are still the goal's.
  op("goal.list_take", { id: goal, list: "hand", items: [B, one, { kind: "chat", id: "nobody" }] });
  assert.deepEqual(things(), { kept: [A, B, far, talk], hand: [far] });
  // Off the goal: not at hand either.
  op("goal.list_take", { id: goal, list: "kept", items: [far, talk] });
  assert.deepEqual(things(), { kept: [A, B], hand: [] });
  assert.match(file(`${folder}/Overview`), /A line I wrote.\n\n```zirma\nwidget: links\n- https:\/\/a\.example\.org\n- Problems \| https:\/\/b\.example\.org\n- https:\/\/found\.example\.org \| found \| It is about this\n```\n$/, "what Zirma found is not the user's yet, and stays in the file");
});

test("what is at hand and what the goal has are two orders: putting one in order leaves the other", () => {
  const { op, goal, folder, things, file, page, notes, world } = setup();
  const a = page("Alpha");
  const webs = ["a", "b", "c", "d"].map((one): BenchItem => ({ kind: "web", url: `https://${one}.example.org` })), one: BenchItem = { kind: "page", page: a };
  op("goal.list_add", { id: goal, list: "kept", items: [webs[0], { ...webs[1], name: "Beta’s site" }, webs[3], one] });
  op("goal.list_add", { id: goal, list: "kept", items: [webs[2], webs[0]], before: webs[3] });
  const named = { ...webs[1], name: "Beta’s site" };
  assert.deepEqual(things(), { kept: [webs[0], named, webs[2], webs[3]], hand: [] }, "a page of the folder needs no row there");
  op("goal.list_add", { id: goal, list: "hand", items: [webs[2], one, webs[1]] });
  op("goal.list_add", { id: goal, list: "hand", items: [webs[3], one], before: one });
  assert.deepEqual(things(), { kept: [webs[0], named, webs[2], webs[3]], hand: [webs[2], webs[3], one, named] }, "at hand it goes by the name it has");
  op("goal.list_sort", { id: goal, list: "hand", items: [named, { kind: "web", url: "https://c.example.org/" }, { kind: "chat", id: "nobody" }] });
  assert.deepEqual(things(), { kept: [webs[0], named, webs[2], webs[3]], hand: [named, webs[3], one, webs[2]] }, "only the ones named change places");
  op("goal.list_sort", { id: goal, list: "kept", items: [webs[3], webs[2], named, webs[0]] });
  assert.deepEqual(things(), { kept: [webs[3], webs[2], named, webs[0]], hand: [named, webs[3], one, webs[2]] });
  const was = file(`${folder}/Overview`);
  op("goal.list_sort", { id: goal, list: "kept", items: [webs[3], webs[2]] });
  op("goal.list_take", { id: goal, list: "hand", items: [webs[0]] });
  op("goal.list_add", { id: goal, list: "kept", items: [webs[0], { kind: "web", url: "https://c.example.org/" }], before: webs[3] });
  assert.equal(file(`${folder}/Overview`), was, "nothing to do writes nothing");
  // Renamed: both lists still lead there. Deleted: the row stays, for the page to say it is gone.
  op("note.create", { parent: null, title: "Elsewhere" });
  op("goal.list_add", { id: goal, list: "kept", items: [{ kind: "page", page: "Elsewhere" }] });
  op("goal.list_add", { id: goal, list: "hand", items: [{ kind: "page", page: "Elsewhere" }] });
  notes.move(world, { id: "Elsewhere", title: "Moved away" });
  notes.move(world, { id: a, title: "Beta" });
  const pages = (items: BenchItem[]) => items.flatMap((item) => (item.kind === "page" ? [item.page] : []));
  assert.deepEqual([pages(things().kept), pages(things().hand)], [["Moved away"], [`${folder}/Beta`, "Moved away"]]);
  notes.trash(world, "Moved away");
  assert.deepEqual([things().kept.length, things().hand.length], [5, 5]);
  // A folder whose overview was deleted gets one with the first item it is given.
  rmSync(join(notes.library(world).library.file(`${folder}/Overview`)));
  assert.deepEqual(things(), { kept: [], hand: [] });
  op("goal.list_add", { id: goal, list: "hand", items: [webs[0]] });
  assert.deepEqual(things(), { kept: [webs[0]], hand: [webs[0]] }, "what is at hand is the thing's");
});

test("an address with a bar or an angle bracket in it is kept, read back as the same one, and never twice", () => {
  const { op, goal, items, things, page } = setup();
  const a = page("Alpha"), odd = ["https://x.example.org/w?titles=A|B", "https://x.example.org/<id>", "https://x.example.org/a|pin"].map((url): BenchItem => ({ kind: "web", url }));
  op("goal.bench_make", { id: goal, bench: "one", name: "One", items: [{ kind: "page", page: a }, odd[0]] });
  op("goal.list_add", { id: goal, list: "hand", items: odd });
  op("goal.list_add", { id: goal, list: "kept", items: odd });
  const written = ["https://x.example.org/w?titles=A%7CB", "https://x.example.org/%3Cid%3E", "https://x.example.org/a%7Cpin"].map((url): BenchItem => ({ kind: "web", url }));
  assert.deepEqual([items("one")[1], things()], [written[0], { kept: written, hand: written }]);
  op("goal.list_take", { id: goal, list: "kept", items: odd });
  assert.deepEqual(things(), { kept: [], hand: [] });
});

test("a page named in another app, with a link's own marks in its name, is listed, kept in a workbench and taken off as any other", () => {
  const { op, goal, things, items, path, page } = setup();
  const odd = ["C# notes", "a|b", "[draft]", "100%23"].map((name): BenchItem => { writeFileSync(path(name), "A line\n"); return { kind: "page", page: name }; });
  const plain: BenchItem = { kind: "page", page: page("Alpha") };
  op("goal.list_add", { id: goal, list: "hand", items: [...odd, plain] });
  op("goal.bench_make", { id: goal, bench: "one", name: "One", items: [odd[0], odd[1]] });
  assert.deepEqual([things().hand, items("one")], [[...odd, plain], [odd[0], odd[1]]]);
  op("goal.list_take", { id: goal, list: "hand", items: [odd[1], odd[3]] });
  assert.deepEqual(things().hand, [odd[0], odd[2], plain]);
});

test("a workbench that is gone says so, a goal that is not there does not", () => {
  const { op, goal } = setup();
  const refusal = (name: string, input: unknown) => { try { op(name, input); return null; } catch (error) { return error instanceof Refused ? [error.code, error.detail?.gone] : error; } };
  assert.deepEqual(refusal("goal.bench_change", { id: goal, bench: "none", name: "Two" }), ["missing", "none"]);
  assert.deepEqual(refusal("goal.list_add", { id: "gnone", list: "kept", items: [{ kind: "web", url: "https://example.org" }] }), ["missing", undefined]);
});

test("a link the user took off the goal does not come back when a workbench that still has it changes its other side", () => {
  const { op, goal, things, items, page } = setup();
  const [a, b] = ["Alpha", "Beta"].map((title): BenchItem => ({ kind: "page", page: page(title) })), web: BenchItem = { kind: "web", url: "https://example.org/x" };
  op("goal.bench_make", { id: goal, bench: "one", name: "One", items: [a, web] });
  op("goal.list_take", { id: goal, list: "kept", items: [web] });
  op("goal.bench_hold", { id: goal, bench: "one", items: [b, a] });
  assert.deepEqual([things().kept, items("one")], [[], [b, a]]);
});

test("put straight at hand, a link is in the goal's own order too, and so is one an overview from before only marked: the two never move each other", () => {
  const { op, goal, folder, things, path } = setup();
  const [one, two, three] = ["1", "2", "3"].map((n): BenchItem => ({ kind: "web", url: `https://${n}.example.org` }));
  op("goal.list_add", { id: goal, list: "hand", items: [one, two, three] });
  op("goal.list_sort", { id: goal, list: "kept", items: [three, one, two] });
  assert.deepEqual(things(), { kept: [three, one, two], hand: [one, two, three] });
  const overview = path(`${folder}/Overview`);
  writeFileSync(overview, "```zirma\nwidget: links\n- https://1.example.org | pin\n- Two | https://2.example.org | pin\n- https://3.example.org | pin\n```\n");
  const named = { ...two, name: "Two" }, was = readFileSync(overview, "utf8");
  op("goal.list_sort", { id: goal, list: "hand", items: [one, named, three] });
  assert.equal(readFileSync(overview, "utf8"), was, "in that order already");
  op("goal.list_sort", { id: goal, list: "hand", items: [three, one, named] });
  assert.deepEqual(things(), { kept: [one, named, three], hand: [three, one, named] });
});

test("a page under a workbench keeps its own name when the workbench is let go, whatever is in it", () => {
  const { op, goal, folder, root, path, index } = setup();
  op("goal.bench_make", { id: goal, bench: "one", name: "One" });
  mkdirSync(join(root, folder, "Overview", "One"));
  for (const name of ["C# notes", "???"]) writeFileSync(join(root, folder, "Overview", "One", `${name}.md`), "A line\n");
  index();
  op("goal.bench_remove", { id: goal, bench: "one" });
  assert.deepEqual(["C# notes", "???"].map((name) => existsSync(path(`${folder}/Overview/${name}`))), [true, true]);
});

test("a workbench whose page was moved while a page of the goal cannot be read: a page of the user's at its old path is let be", () => {
  const { op, goal, folder, notes, benches, path, file, index } = setup();
  op("goal.bench_make", { id: goal, bench: "b1", name: "Table" });
  op("goal.page", { id: goal, which: "route" });
  const plan = `${folder}/Plan`, was = benches()[0].page, library = notes.library;
  renameSync(path(was), path(`${was} moved`));
  writeFileSync(path(was), "Notes written after the move.\n");
  notes.library = (world) => {
    const found = library(world), read = found.library.read.bind(found.library);
    found.library.read = (id) => { if (id === plan) throw new Error("Unavailable"); return read(id); };
    return found;
  };
  index();
  for (const [name, input] of [["goal.bench_remove", {}], ["goal.bench_change", { name: "Other" }], ["goal.bench_hold", { items: [] }]] as const)
    assert.throws(() => op(name, { id: goal, bench: "b1", ...input }), { name: "Refused", code: "changed" }, name);
  assert.equal(file(was), "Notes written after the move.\n");
  assert.ok(existsSync(path(`${was} moved`)));
});

test("the links in groups of the user's: each a list of its own in the overview, in their order, one with nothing in it too", () => {
  const { op, goal, folder, things, path, file, world, notes } = setup("en");
  const [a, b, c, d]: BenchItem[] = ["a", "b", "c", "d"].map((one) => ({ kind: "web", url: `https://${one}.example.org` }));
  op("goal.list_add", { id: goal, list: "kept", items: [a, b, c] });
  op("goal.list_add", { id: goal, list: "hand", items: [b] });
  writeFileSync(path(`${folder}/Overview`), `${file(`${folder}/Overview`)}\nA line of mine.\n`);
  op("goal.link_group_make", { id: goal, name: " Practice \n sets ", items: [b, { ...d }] });
  const inIt = (item: BenchItem, group: string) => ({ ...item, group });
  assert.deepEqual(things(), { kept: [a, c, inIt(b, "Practice sets")], hand: [b], groups: ["Practice sets"] }, "one the goal has not is no link of it; what is at hand stays");
  assert.match(file(`${folder}/Overview`), /```zirma\nwidget: links\n- https:\/\/a\.example\.org\n- https:\/\/c\.example\.org\n- https:\/\/b\.example\.org \| pin\n```\n\n```zirma\nwidget: links\ngroup: Practice sets\n- https:\/\/b\.example\.org\n```\n\nA line of mine\.\n$/);
  // Made again after an answer that never came: one. Another, before it, with nothing in it.
  op("goal.link_group_make", { id: goal, name: "Practice sets" });
  op("goal.link_group_make", { id: goal, name: "Apply: now", at: 0 });
  assert.deepEqual(things().groups, ["Apply: now", "Practice sets"]);
  // Put in one: last, before one of its links, and straight from elsewhere. Out of it again: after what is in none.
  op("goal.link_place", { id: goal, items: [a], group: "Practice sets" });
  op("goal.link_place", { id: goal, items: [a], before: b });
  op("goal.list_add", { id: goal, list: "kept", items: [d], group: "Apply: now" });
  assert.deepEqual(things().kept, [c, inIt(d, "Apply: now"), inIt(a, "Practice sets"), inIt(b, "Practice sets")]);
  const was = file(`${folder}/Overview`);
  op("goal.link_place", { id: goal, items: [a], before: a });
  op("goal.link_place", { id: goal, items: [{ kind: "web", url: "https://nobody.example.org" }], group: "Practice sets" });
  op("goal.link_group_order", { id: goal, names: ["nobody", "Apply: now"] });
  op("goal.link_group_rename", { id: goal, name: "nobody", to: "Somebody" });
  op("goal.link_group_remove", { id: goal, name: "nobody" });
  assert.equal(file(`${folder}/Overview`), was, "nothing to do writes nothing");
  op("goal.link_place", { id: goal, items: [a] });
  assert.deepEqual(things().kept, [c, a, inIt(d, "Apply: now"), inIt(b, "Practice sets")]);
  // In another order, and called something else: the line between the lists stays where it was.
  op("goal.link_group_order", { id: goal, names: ["Practice sets", "Apply: now"] });
  op("goal.link_group_rename", { id: goal, name: "Practice sets", to: "Practice" });
  assert.deepEqual([things().groups, things().kept], [["Practice", "Apply: now"], [c, a, inIt(b, "Practice"), inIt(d, "Apply: now")]]);
  assert.match(file(`${folder}/Overview`), /A line of mine\.\n$/);
  assert.throws(() => op("goal.link_group_rename", { id: goal, name: "Practice", to: "Apply: now" }), (error: unknown) => error instanceof Refused && error.code === "invalid");
  assert.throws(() => op("goal.link_group_make", { id: goal, name: "  " }), (error: unknown) => error instanceof Refused && error.code === "invalid");
  // Zirma reads which group a link is in.
  assert.deepEqual(readingOf(world, { library: notes.library(world).library }, goal).links.at(-1), "https://d.example.org → https://d.example.org (in the group “Apply: now”)");
  // Let go: its links are in none, and made again as it was, they are in it.
  op("goal.link_group_remove", { id: goal, name: "Practice" });
  assert.deepEqual(things(), { kept: [c, a, b, inIt(d, "Apply: now")], hand: [b], groups: ["Apply: now"] });
  op("goal.link_group_make", { id: goal, name: "Practice", at: 0, items: [b] });
  assert.deepEqual(things().kept, [c, a, inIt(b, "Practice"), inIt(d, "Apply: now")]);
  for (const name of ["Practice", "Apply: now"]) op("goal.link_group_remove", { id: goal, name });
  assert.deepEqual(things(), { kept: [c, a, b, d], hand: [b] });
  assert.equal(file(`${folder}/Overview`).match(/```zirma/g)?.length, 1);
  assert.match(file(`${folder}/Overview`), /\n```\n\nA line of mine\.\n$/);
});

test("an overview whose lists are all groups: what is in none goes before them, and the last group let go is the list for it", () => {
  const { op, goal, folder, things, path, file } = setup("en");
  const [a, b]: BenchItem[] = ["a", "b"].map((one) => ({ kind: "web", url: `https://${one}.example.org` }));
  op("goal.list_add", { id: goal, list: "kept", items: [a] });
  const overview = path(`${folder}/Overview`);
  writeFileSync(overview, "Above.\r\n\r\n```zirma\r\nwidget: links\r\ngroup: One\r\n- https://a.example.org\r\n```\r\n\r\nBelow.\r\n");
  op("goal.list_add", { id: goal, list: "kept", items: [b] });
  assert.equal(readFileSync(overview, "utf8"), "Above.\r\n\r\n```zirma\r\nwidget: links\r\n- https://b.example.org\r\n```\r\n\r\n```zirma\r\nwidget: links\r\ngroup: One\r\n- https://a.example.org\r\n```\r\n\r\nBelow.\r\n");
  op("goal.list_take", { id: goal, list: "kept", items: [b] });
  writeFileSync(overview, "Above.\n\n```zirma\nwidget: links\ngroup: One\n- https://a.example.org\n```\n");
  op("goal.link_group_remove", { id: goal, name: "One" });
  assert.deepEqual([things(), file(`${folder}/Overview`)], [{ kept: [a], hand: [] }, "Above.\n\n```zirma\nwidget: links\n- https://a.example.org\n```\n"]);
  // One only marked as at hand, as before the two orders were apart, is put in a group by a row of its own.
  writeFileSync(overview, "```zirma\nwidget: links\n- https://a.example.org | pin\n```\n");
  op("goal.link_group_make", { id: goal, name: "Two", items: [a] });
  assert.deepEqual(things(), { kept: [{ ...a, group: "Two" }], hand: [a], groups: ["Two"] });
  op("goal.list_take", { id: goal, list: "hand", items: [a] });
  assert.deepEqual(things(), { kept: [{ ...a, group: "Two" }], hand: [], groups: ["Two"] });
});
