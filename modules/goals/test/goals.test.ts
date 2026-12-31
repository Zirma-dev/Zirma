/** The goals module (docs/design/goals.md 4.1): a goal is a folder of the notes, read by the shape of its
 * own file. Every library is a temporary folder of made-up goals. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld, type World } from "@zirma/core";
import { invokeOp, runQuery } from "@zirma/module-kit";
import { createNotesModule } from "@zirma/module-notes";
import { createGoalsModule, indexGoals, nameFrom, readGoal, writeGoal, type GoalDetail, type GoalsSnapshot } from "../src/index.ts";

function setup(locale: "zh" | "en" = "zh") {
  const root = mkdtempSync(join(tmpdir(), "zirma-goals-test-"));
  // What is kept by a page's path outside the notes follows through the notes' own `onMoved` (cli.ts).
  const moved: string[] = [];
  const notes = createNotesModule({ defaultRoot: root, onMoved: (_world, { from, to }) => { if (!moved.includes(`${from} -> ${to}`)) moved.push(`${from} -> ${to}`); } });
  const module = createGoalsModule({ notes });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library } = notes.library(world);
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [notes, module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  const goals = () => (module.snapshot!(world) as GoalsSnapshot).goals;
  const detail = (id: string) => runQuery([module], world, "goal.detail", { id }) as GoalDetail;
  const file = (path: string) => readFileSync(join(root, `${path}.md`), "utf8");
  const write = (path: string, text: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, `${path}.md`), text); };
  return { root, world, notes, module, library, op, goals, detail, file, write, moved, index: () => indexGoals(world, notes) };
}

test("the goal's file: the sentence, then why; rewriting one leaves the rest as it was", () => {
  const text = "---\nzirma-goal: gabc\ndeadline: \"2027-05-31\"\npace: 3\ntags: [a]\n---\nLearn linear algebra,\nwell enough to read papers\n\n## What I want it for\n\nTo follow the proofs.\n\n## Other\nMy own note.\n";
  assert.deepEqual(readGoal(text), { id: "gabc", sentence: "Learn linear algebra, well enough to read papers", words: "", why: "To follow the proofs.", deadline: "2027-05-31", pace: 3, state: null, color: null, group: null, reads: [], created: null, tidy: true });
  // The sites Zirma may read for the goal: each once, by its site, whatever else the line holds.
  assert.deepEqual(readGoal("---\nreads: problems.example.com, Course.example.edu,  , problems.example.com, not a site!\n---\nx\n").reads, ["problems.example.com", "course.example.edu"]);
  // Where the folder stands on the shelf and its colour are two more properties, read as written.
  assert.deepEqual([readGoal("---\nstate: Paused\ncolor: teal\n---\nx\n").state, readGoal("---\nstate: Paused\ncolor: teal\n---\nx\n").color], ["paused", "teal"]);
  const next = writeGoal(text, { why: "For a new job.\nAnd out of curiosity." }, "Why");
  assert.equal(readGoal(next).why, "For a new job.\nAnd out of curiosity.");
  assert.match(next, /tags: \[a\]\n---\nLearn linear algebra,\nwell enough to read papers\n\n## What I want it for\n\nFor a new job.\nAnd out of curiosity.\n\n## Other\nMy own note.\n$/);
  // A file with no heading gets the one named; a deadline that is not a date is none.
  assert.equal(writeGoal("One line\n", { why: "Because" }, "Why I want it"), "One line\n\n## Why I want it\n\nBecause\n");
  // …but no empty heading when there is no why: changing the sentence of a file without one adds none.
  assert.equal(writeGoal("One line\n", { sentence: "Two lines" }, "Why I want it"), "Two lines\n");
  assert.equal(readGoal("---\ndeadline: someday\npace: 12\n---\nx\n").deadline, null);
  assert.equal(readGoal("---\ndeadline: someday\npace: 12\n---\nx\n").pace, null);
  // A file written by hand with a title at its top: the sentence is what follows it, and the title stays.
  const titled = "# Japanese\n\nRead work mail within a year\n\n## Why it matters\nNeeded at work.\n";
  assert.deepEqual([readGoal(titled).sentence, readGoal(titled).why], ["Read work mail within a year", "Needed at work."]);
  assert.equal(writeGoal(titled, { sentence: "Read work mail within six months" }, "Why"), "# Japanese\n\nRead work mail within six months\n\n## Why it matters\n\nNeeded at work.\n");
});

test("what the user wrote about the goal below its sentence stays as they wrote it, whichever part is changed", () => {
  const plan = "In three steps:\n\n- N5 by June\n- N3 by the end of the year\n\n| Month | Book |\n| --- | --- |\n| January | Genki |\n";
  const text = `---\nzirma-goal: g1\n---\nRead work mail.\n\n${plan}\n## Why I want it\n\nNeeded at work.\n\n1. And for trips.\n`;
  assert.deepEqual([readGoal(text).sentence, readGoal(text).why], ["Read work mail.", "Needed at work.\n\n1. And for trips."]);
  assert.equal(writeGoal(text, { why: "For books." }, "Why"), text.replace("Needed at work.\n\n1. And for trips.", "For books."));
  assert.equal(writeGoal(text, { sentence: "Read novels." }, "Why"), text.replace("Read work mail.", "Read novels."));
  // A list right under the sentence is not part of it; what cannot be a sentence gets one above it.
  assert.equal(writeGoal("Read work mail:\n- N5\n- N3\n", { sentence: "Read novels:" }, "Why"), "Read novels:\n- N5\n- N3\n");
  assert.equal(readGoal("| a |\n| --- |\n").sentence, "");
  assert.equal(writeGoal("```\ncode\n\n## not a heading\n```\n", { sentence: "Learn C" }, "Why"), "Learn C\n```\ncode\n\n## not a heading\n```\n");
});

test("reading the state makes nothing in the notes: the page about the user waits until the notes are opened", () => {
  const root = mkdtempSync(join(tmpdir(), "zirma-goals-test-")), notes = createNotesModule({ defaultRoot: root }), module = createGoalsModule({ notes });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...module.migrations]);
  invokeOp(world, [notes, module], { op: "goal.create", requestId: "r1", input: { sentence: "Learn to sail", name: "Sailing" } });
  // The app opens and saves the language it found: from now on opening the notes makes that page.
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', '\"en\"', '2026-01-01T00:00:00Z')").run();
  const kept = () => [world.db.prepare("SELECT count(*) AS n FROM core_events").get()!.n, readdirSync(root, { recursive: true }).toSorted()], before = kept();
  assert.deepEqual((module.snapshot!(world) as GoalsSnapshot).goals.map((goal) => goal.name), ["Sailing"]);
  assert.deepEqual(kept(), before);
});

test("a folder's name comes from the sentence, cut at a clause", () => {
  assert.equal(nameFrom("学会线性代数，到能看懂机器学习论文里的推导"), "学会线性代数");
  assert.equal(nameFrom("Ship a small product people pay for"), "Ship a small product people");
  assert.equal(nameFrom("Ship a small product that people pay for, and put it online"), "Ship a small product that");
  assert.equal(nameFrom("一年内换一份后端工程师的工作"), "一年内换一份后端工程师的工作");
  assert.equal(nameFrom("Learn Node.js well"), "Learn Node.js well");
  assert.equal(nameFrom("  "), "Goal");
});

test("a new goal is a folder of the notes with its own file and its overview and nothing else, named in English whatever the user's language", () => {
  const { op, goals, file, root, detail } = setup();
  const made = op("goal.create", { sentence: "Learn linear algebra, well enough to follow a paper" });
  assert.ok(made.id);
  assert.deepEqual(readdirSync(join(root, "Goals/Learn linear algebra")).sort(), ["Goal.md", "Overview.md"].sort());
  assert.match(file("Goals/Learn linear algebra/Overview"), /^---\ncreated: \d{4}-\d\d-\d\d\n---\n$/, "the overview lists nothing yet");
  assert.match(file("Goals/Learn linear algebra/Goal"), new RegExp(`^---\\nzirma-goal: ${made.id}\\ncreated: \\d{4}-\\d\\d-\\d\\d\\ncolor: blue\\n---\\nLearn linear algebra, well enough to follow a paper\\n$`), "nothing asked of it: no heading waiting for why");
  assert.deepEqual(goals().map((goal) => [goal.id, goal.name, goal.sentence, goal.deadline, goal.pace]), [[made.id, "Learn linear algebra", "Learn linear algebra, well enough to follow a paper", null, null]]);
  assert.deepEqual(detail(made.id as string).pages, { folder: "Goals/Learn linear algebra", goal: "Goals/Learn linear algebra/Goal", picture: null, route: null, overview: "Goals/Learn linear algebra/Overview" });
  // Devices are told which folder is the goal's: a page in it is on its bench.
  assert.deepEqual(goals().map((goal) => goal.folder), ["Goals/Learn linear algebra"]);
  // A second goal with the same words gets a folder of its own.
  op("goal.create", { sentence: "Learn linear algebra, once more" });
  assert.deepEqual(goals().map((goal) => goal.name), ["Learn linear algebra", "Learn linear algebra 2"]);
  // The same names when the user reads Zirma in English.
  const english = setup("en");
  english.op("goal.create", { sentence: "Read papers", name: "Papers" });
  assert.deepEqual(readdirSync(join(english.root, "Goals/Papers")).sort(), ["Goal.md", "Overview.md"]);
  // A folder needs a name or the goal's sentence.
  assert.throws(() => op("goal.create", { name: "  ", sentence: " " }), { name: "Refused", code: "invalid" });
});

test("a goal's overview is the one page of its name in the folder, made once", () => {
  const { op, file, detail, write, index, goals } = setup();
  const id = op("goal.create", { sentence: "Read work mail in Japanese within a year", name: "Japanese" }).id as string;
  // Asked for again, it is the one there is: what the user put on it stays.
  write("Goals/Japanese/Overview", "My table.\n\n```zirma\nwidget: doors\n- https://example.com\n```\n");
  assert.deepEqual(op("goal.page", { id, which: "overview" }), { page: "Goals/Japanese/Overview" });
  assert.match(file("Goals/Japanese/Overview"), /^My table./);
  // A folder made by hand, or before goals had overviews, has none until the user asks; then it is made, once.
  write("Goals/Running/Goal", "Run three times a week\n");
  index();
  const hand = goals().find((goal) => goal.name === "Running")!;
  assert.equal(detail(hand.id).pages.overview, null);
  assert.deepEqual(op("goal.page", { id: hand.id, which: "overview" }), { page: "Goals/Running/Overview" });
  assert.equal(detail(hand.id).pages.overview, "Goals/Running/Overview");
  // One by the name it had before is found as well (old-names.test.ts renames those there were).
  write("Goals/Reading/Goal", "A book a month\n");
  write("Goals/Reading/Workbench", "```zirma\nwidget: note\n```\n");
  index();
  const other = goals().find((goal) => goal.name === "Reading")!;
  assert.equal(detail(other.id).pages.overview, "Goals/Reading/Workbench");
  assert.deepEqual(op("goal.page", { id: other.id, which: "overview" }), { page: "Goals/Reading/Workbench" });
  // Renaming the goal's folder takes its overview with it.
  op("goal.update", { id, name: "Nihongo" });
  assert.equal(detail(id).pages.overview, "Goals/Nihongo/Overview");
});

test("the user changes the sentence, the why, the deadline, the pace and the name; the files follow", () => {
  const { op, goals, file, detail, moved, root } = setup();
  const id = op("goal.create", { sentence: "Sell a small product" }).id as string;
  assert.deepEqual(op("goal.update", { id, why: "To have something of my own.", deadline: "2027-06-30", pace: 3 }), { ok: true });
  assert.deepEqual([detail(id).why, goals()[0].deadline, goals()[0].pace], ["To have something of my own.", "2027-06-30", 3]);
  assert.match(file("Goals/Sell a small product/Goal"), /deadline: "2027-06-30"\npace: "?3"?\n---\nSell a small product\n\n## Why I want it\n\nTo have something of my own.\n$/);
  op("goal.update", { id, deadline: null, sentence: "Sell a product people pay for" });
  assert.deepEqual([goals()[0].deadline, goals()[0].sentence, goals()[0].pace], [null, "Sell a product people pay for", 3]);
  // Renaming moves the folder; the id, and so everything recorded, stays.
  op("goal.page", { id, which: "route" });
  op("goal.update", { id, name: "Product" });
  assert.ok(existsSync(join(root, "Goals/Product/Plan.md")) && !existsSync(join(root, "Goals/Sell a small product")));
  assert.deepEqual([goals()[0].id, goals()[0].name, detail(id).pages.route], [id, "Product", "Goals/Product/Plan"]);
  // The folder's move comes first, with the pages under it; reading the folder again may tell of them once more.
  assert.equal(moved[0], "Goals/Sell a small product -> Goals/Product");
  assert.throws(() => op("goal.update", { id: "nope", pace: 2 }), { name: "Refused", code: "missing" });
});

test("a goal whose file is gone is refused before its folder is renamed: nothing was written", () => {
  const { op, goals, moved, root } = setup();
  const { id } = op("goal.create", { sentence: "Learn colour" }) as { id: string };
  const [{ folder }] = goals();
  rmSync(join(root, `${folder}/Goal.md`));
  assert.throws(() => op("goal.update", { id, name: "Colour", pace: 3 }), { name: "Refused", code: "missing" });
  assert.ok(existsSync(join(root, folder)), "the folder keeps its name");
  assert.deepEqual(moved, []);
});

test("a folder made by hand is a goal; a copy gets its own id; a removed goal comes back as it was", () => {
  const { op, goals, detail, write, file, index, root } = setup();
  write("Goals/Japanese/Goal", "Read work mail in Japanese within a year\n");
  write("Goals/Not goals/Any page", "x\n");
  index();
  const [hand] = goals();
  assert.deepEqual([goals().length, hand.name, hand.sentence], [1, "Japanese", "Read work mail in Japanese within a year"]);
  assert.match(file("Goals/Japanese/Goal"), new RegExp(`^---\\nzirma-goal: ${hand.id}\\n---\\n`));
  // Copied in the Finder: two folders with one id in their files.
  write("Goals/Japanese copy/Goal", file("Goals/Japanese/Goal"));
  index();
  assert.equal(new Set(goals().map((goal) => goal.id)).size, 2);
  assert.equal(goals().find((goal) => goal.name === "Japanese")!.id, hand.id);
  // A copy that sorts before the original does not take the original's id either: the index knows whose it is.
  write("Goals/0 Japanese/Goal", file("Goals/Japanese/Goal"));
  index();
  assert.equal(goals().find((goal) => goal.name === "Japanese")!.id, hand.id);
  assert.equal(new Set(goals().map((goal) => goal.id)).size, 3);

  assert.deepEqual(op("goal.page", { id: hand.id, which: "route" }), { page: "Goals/Japanese/Plan" });
  const removed = op("goal.remove", { id: hand.id });
  assert.ok(removed.entry);
  assert.ok(!existsSync(join(root, "Goals/Japanese")));
  assert.deepEqual(goals().map((goal) => goal.name).sort(), ["0 Japanese", "Japanese copy"]);
  assert.deepEqual(op("goal.restore", { entry: removed.entry }), { ok: true });
  const back = goals().find((goal) => goal.name === "Japanese")!;
  assert.deepEqual([back.id, detail(back.id).pages.route], [hand.id, "Goals/Japanese/Plan"]);
});

test("a property of the goal's file is read among its properties only, whatever the file's line ends", () => {
  // Written on another system: a byte-order mark, and CRLF line ends.
  const far = readGoal("\uFEFF---\r\nzirma-goal: gabc\r\ncreated: \"2026-11-02T09:30\"\r\ntidy: Off\r\n---\r\nLearn it\r\n");
  assert.deepEqual([far.id, far.created, far.tidy, far.sentence], ["gabc", "2026-11-02", false, "Learn it"]);
  // A line of the user's own words that looks like a property is their words.
  const words = readGoal("---\nzirma-goal: gabc\n---\nLearn it\n\n## Why\n\ncreated: 2020-01-01\ntidy: off\n");
  assert.deepEqual([words.created, words.tidy, words.why], [null, true, "created: 2020-01-01\ntidy: off"]);
  assert.equal(readGoal("---\ncreated: someday\n---\nx\n").created, null);

  // So a folder is not taken for an old one by a line of its page: the folders nobody placed stand oldest first.
  const { op, goals, write, index } = setup("en");
  op("goal.create", { name: "Made here" });
  write("Goals/By hand/Goal", "Learn it\n\ncreated: 2020-01-01 was when I first tried\n");
  index();
  assert.deepEqual(goals().map((goal) => goal.name), ["Made here", "By hand"]);
});

test("a reused path cannot redirect an edit, a deletion, an archive or a draft", () => {
  const { op, file, index, detail } = setup();
  const id = op("goal.create", { name: "Original" }).id as string;
  op("goal.create", { name: "Replacement" });
  op("note.move", { id: "Goals/Original", title: "Moved" });
  op("note.move", { id: "Goals/Replacement", title: "Original" });
  const before = file("Goals/Original/Goal");
  for (const name of ["goal.update", "goal.remove", "goal.archive", "goal.page"]) {
    const patch = name === "goal.update" ? { sentence: "Only for Original" } : name === "goal.page" ? { which: "route" } : {};
    assert.throws(() => op(name, { id, ...patch }), { code: "changed" });
    assert.equal(file("Goals/Original/Goal"), before);
  }
  index();
  op("goal.update", { id, sentence: "Only for Original" });
  assert.equal(detail(id).folder, "Goals/Moved");
  assert.equal(file("Goals/Original/Goal"), before);
});

test("a late deletion cannot reach a copy in another library, even with the same id", () => {
  const { op, root, file, write, index, goals } = setup();
  const id = op("goal.create", { name: "Study" }).id;
  const library = goals()[0].library;
  const page = "Other/Goals/Study/Goal", before = file("Goals/Study/Goal");
  write(page, before);
  op("note.library", { root: join(root, "Other") });
  assert.throws(() => op("goal.remove", { id }), { code: "changed" });
  assert.equal(file(page), before);
  assert.equal(goals().length, 0);
  index();
  assert.equal(goals()[0].id, id);
  assert.throws(() => op("goal.remove", { id, library }), { code: "changed" });
  assert.equal(file(page), before);
});

/** Pages of the library that cannot be read for now, as when a drive drops out or a file's rights are wrong. */
function failing({ notes }: Pick<ReturnType<typeof setup>, "notes">) {
  const pages = new Set<string>(), library = notes.library;
  notes.library = (world) => {
    const found = library(world), read = found.library.read.bind(found.library);
    found.library.read = (page) => {
      if (pages.has(page)) throw new Error("Unavailable");
      return read(page);
    };
    return found;
  };
  return pages;
}

test("an incomplete scan never hands the original's id to a copy or rewrites either file", () => {
  const made = setup(), { op, write, file, goals, index } = made;
  const id = op("goal.create", { name: "Original" }).id;
  const original = "Goals/Original/Goal", copy = "Goals/Copy/Goal", text = file(original);
  write(copy, text);
  const unavailable = failing(made).add(original);
  index();
  assert.deepEqual([file(original), file(copy), goals().map((one) => [one.id, one.name])], [text, text, [[id, "Original"]]]);
  unavailable.clear();
  index();
  assert.equal(file(original), text);
  assert.notEqual(file(copy), text);
  assert.deepEqual([goals().length, goals().find((one) => one.id === id)?.name], [2, "Original"]);
});

test("one folder that cannot be read keeps its place, and the others are changed, made and let go as before", () => {
  const made = setup(), { op, world, root, file, write, goals, index } = made;
  const [away, beta, gamma] = ["Away", "Beta", "Gamma"].map((name) => op("goal.create", { name, sentence: `About ${name}` }).id as string);
  const page = "Goals/Away/Goal", before = file(page);
  const unavailable = failing(made).add(page);
  op("goal.update", { id: beta, sentence: "New words" });
  op("goal.remove", { id: gamma });
  op("goal.create", { name: "Delta" });
  assert.deepEqual(goals().map((one) => [one.name, one.sentence]), [["Away", "About Away"], ["Beta", "New words"], ["Delta", ""]]);
  assert.deepEqual(readdirSync(join(root, "Goals")).sort(), ["Away", "Beta", "Delta"], "nothing is left half made");
  // Itself it cannot be changed, and says so.
  assert.throws(() => op("goal.update", { id: away, sentence: "Lost" }), /Unavailable/);
  // An index from before it kept the library is bound at the first start, this folder's row with it.
  world.db.exec("UPDATE goal_goals SET library = NULL");
  index();
  assert.deepEqual(goals().map((one) => one.name), ["Away", "Beta", "Delta"]);
  unavailable.clear();
  assert.equal(file(page), before);
  write(page, before.replace("About Away", "Back"));
  index();
  assert.deepEqual(goals().map((one) => [one.id === away, one.sentence]), [[true, "Back"], [false, "New words"], [false, ""]]);
});

test("an overview that cannot be read keeps its goal as it was, and the lists of the others are still told", () => {
  const made = setup(), { op, world, module, goals, index } = made;
  const [away, beta] = ["Away", "Beta"].map((name) => op("goal.create", { name }).id as string);
  const link = { kind: "web", url: "https://course.example.edu/one" };
  op("goal.list_add", { id: beta, list: "kept", items: [link] });
  failing(made).add("Goals/Away/Overview");
  index();
  assert.deepEqual(goals().map((one) => [one.id, one.overview]), [[away, "Goals/Away/Overview"], [beta, "Goals/Beta/Overview"]]);
  const kept = runQuery([module], world, "goal.kept", {}) as Record<string, { url?: string }[]>;
  assert.deepEqual([kept[away], kept[beta].map((one) => one.url)], [[], [link.url]]);
});

test("only fields edited since the card opened may be changed, with matching original values", () => {
  const { op, detail } = setup();
  const id = op("goal.create", { name: "Study", sentence: "First" }).id as string;
  op("goal.update", { id, sentence: "New" });
  op("goal.update", { id, why: "Interested", base: { sentence: "First", why: "" } });
  assert.equal(detail(id).sentence, "New");
  assert.throws(() => op("goal.update", { id, name: "Moved", sentence: "Late", base: { sentence: "First" } }), { code: "changed" });
  assert.deepEqual([detail(id).name, detail(id).sentence, detail(id).why], ["Study", "New", "Interested"]);
  op("goal.update", { id, name: "First move" });
  assert.throws(() => op("goal.update", { id, name: "Late", base: { name: "Study" } }), { code: "changed" });
});

test("the sites Zirma may read are allowed and taken back one by one, whatever another window did to the list meanwhile", () => {
  const { op, detail } = setup();
  const id = op("goal.create", { name: "Study" }).id as string, reads = () => detail(id).reads;
  op("goal.update", { id, reads: ["a.example.com"], base: { reads: [] } });
  // Another window allowed a second one. This one, which has not seen it, takes the first back, then allows a third.
  op("goal.update", { id, reads: ["a.example.com", "b.example.com"], base: { reads: ["a.example.com"] } });
  op("goal.update", { id, reads: [], base: { reads: ["a.example.com"] } });
  assert.deepEqual(reads(), ["b.example.com"]);
  op("goal.update", { id, reads: ["a.example.com", "c.example.com"], base: { reads: ["a.example.com"] } });
  assert.deepEqual(reads(), ["b.example.com", "c.example.com"], "the one taken back meanwhile does not come back with it");
  op("goal.update", { id, reads: ["c.example.com"] });
  assert.deepEqual(reads(), ["c.example.com"], "with no list seen, the list is as given");
});

test("a conflicting save during a rename rolls back the move without changing the original", () => {
  const { op, notes, file, goals } = setup();
  const id = op("goal.create", { name: "Original", sentence: "Keep this" }).id;
  const before = file("Goals/Original/Goal");
  notes.save = () => ({ ok: false, reason: "changed", current: null });
  assert.throws(() => op("goal.update", { id, name: "Moved", sentence: "Late" }), { code: "changed" });
  assert.equal(file("Goals/Original/Goal"), before);
  assert.equal(goals()[0].name, "Original");
});
