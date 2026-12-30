/** What names a page follows it when it is renamed or moved (docs/design/notes.md 4.4 #5): the links in words, and the
 * rows of a links component, which are no words of the page (docs/design/workbench.md §16.4). The same when the move
 * is taken back. Every library is a temporary folder of made-up pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CORE_MIGRATIONS, openWorld, type World } from "@zirma/core";
import { createNotesModule, indexLibrary } from "../src/index.ts";
import { movePage } from "../src/domain.ts";
import { flipHistory } from "../src/history.ts";
import { writeDoor } from "../src/markdown/index.ts";

const block = (...lines: string[]) => `\`\`\`zirma\n${lines.join("\n")}\n\`\`\`\n`;
const links = (...rows: string[]) => block("widget: links", ...rows.map((row) => `- ${row}`));

function setup(pages: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "zirma-relink-test-"));
  const module = createNotesModule({ defaultRoot: root });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  const { library } = module.library(world);
  const file = (id: string) => join(root, `${id}.md`);
  for (const [id, text] of Object.entries(pages)) { mkdirSync(dirname(file(id)), { recursive: true }); writeFileSync(file(id), text); }
  indexLibrary(world, library);
  const move = (id: string, to: { title?: string; parent?: string | null }) => movePage(world, library, { id, ...to });
  const flip = (redo = false) => flipHistory(world, library, world.db.prepare("SELECT id FROM note_history WHERE kind = 'rename' ORDER BY rowid LIMIT 1").get()!.id as string, redo);
  const steps = (page: string) => world.db.prepare("SELECT count(*) AS n FROM note_history WHERE page = ? AND kind = 'links'").get(page)!.n;
  return { read: (id: string) => readFileSync(file(id), "utf8"), move, flip, steps };
}

test("a row follows a renamed page, and nothing else of the page changes", () => {
  const cover = `---\ncreated: 2026-12-01\n---\nMistakes is named here.\n\n${links("Mistakes.md | pin", "Review | Mistakes.md", "https://example.com/Mistakes | pin", "Asked | zirma://chat/c1", "No such page.md")}\nAfter.\n`;
  const { read, move, steps } = setup({ "Study/Workbench": cover, "Study/Mistakes": "x\n" });
  assert.deepEqual(move("Study/Mistakes", { title: "Corrections" }).changed, ["Study/Workbench"]);
  assert.equal(read("Study/Workbench"), cover.replace("- Mistakes.md | pin", "- Corrections.md | pin").replace("Review | Mistakes.md", "Review | Corrections.md"));
  assert.equal(steps("Study/Workbench"), 1, "one step in the page's history, so it can be seen and taken back");
});

test("a link in words and a row on one page are one save", () => {
  const { read, move, steps } = setup({ "Study/Workbench": `See [[Mistakes]].\n\n${links("Mistakes.md | pin")}`, "Study/Mistakes": "x\n" });
  move("Study/Mistakes", { title: "Corrections" });
  assert.equal(read("Study/Workbench"), `See [[Corrections]].\n\n${links("Corrections.md | pin")}`);
  assert.equal(steps("Study/Workbench"), 1);
});

test("a rename taken back, and done again, takes links and rows with it", () => {
  const before = `See [[Mistakes|mine]].\n\n${links("Mistakes.md | pin")}`, after = `See [[Corrections|mine]].\n\n${links("Corrections.md | pin")}`;
  const { read, move, flip } = setup({ "Study/Workbench": before, "Study/Mistakes": "x\n" });
  move("Study/Mistakes", { title: "Corrections" });
  assert.equal(read("Study/Workbench"), after);
  flip();
  assert.equal(read("Study/Workbench"), before);
  flip(true);
  assert.equal(read("Study/Workbench"), after);
});

test("a page moved out of the folder is named by its whole path; one a name still finds is left as written", () => {
  const { read, move } = setup({ "Study/Workbench": links("Handouts/Lecture 4.md | pin", "Cheatsheet.md"), "Study/Handouts/Lecture 4": "x\n", "Study/Cheatsheet": "x\n", "Elsewhere": "x\n" });
  assert.deepEqual(move("Study/Cheatsheet", { parent: "Elsewhere" }).changed, [], "its name alone still says which page it is");
  move("Study/Handouts/Lecture 4", { parent: "Elsewhere" });
  assert.equal(read("Study/Workbench"), links("Elsewhere/Lecture 4.md | pin", "Cheatsheet.md"));
});

test("rows that name pages under the page that moved follow it", () => {
  const { read, move } = setup({ "Study/Workbench": links("Handouts/Lecture 4.md", "Handouts/Lecture 5.md"), "Study/Handouts": "x\n", "Study/Handouts/Lecture 4": "x\n", "Study/Handouts/Lecture 5": "x\n", "Old/Lecture 4": "x\n" });
  move("Study/Handouts", { title: "Course" });
  assert.equal(read("Study/Workbench"), links("Course/Lecture 4.md", "Course/Lecture 5.md"));
});

test("a page that gets the name of another: links to that one by its name alone say its whole path, and no others change", () => {
  const { read, move, flip } = setup({ "Start": "See [[Plan#June|the plan]] and [[Route]].\n", "Trips/Kyoto": "[[Plan]] and [[Trips/Plan]]\n", "Trips/Plan": "x\n", "Study/Route": "x\n" });
  assert.deepEqual(move("Study/Route", { title: "Plan" }).changed, ["Start"]);
  assert.equal(read("Start"), "See [[Trips/Plan#June|the plan]] and [[Study/Plan]].\n");
  assert.equal(read("Trips/Kyoto"), "[[Plan]] and [[Trips/Plan]]\n", "from its own folder the name still says which");
  flip();
  assert.equal(read("Start"), "See [[Trips/Plan#June|the plan]] and [[Study/Route]].\n", "taken back, both still lead where they led");
});

test("the whole folder renamed: rows beside the page still hold, rows by a whole path follow", () => {
  const { read, move } = setup({ "Study": "x\n", "Study/Workbench": links("Mistakes.md | pin"), "Study/Workbench/Derivation": links("Study/Mistakes.md"), "Study/Mistakes": "x\n", "Old/Mistakes": "x\n" });
  assert.deepEqual(move("Study", { title: "Machine learning" }).changed, ["Machine learning/Workbench/Derivation"]);
  assert.equal(read("Machine learning/Workbench"), links("Mistakes.md | pin"));
  assert.equal(read("Machine learning/Workbench/Derivation"), links("Machine learning/Mistakes.md"));
});

test("of two pages with one name, only the row that led to the one that moved changes", () => {
  const { read, move } = setup({ "One/Workbench": links("Plan.md"), "Two/Workbench": links("Plan.md"), "One/Plan": "x\n", "Two/Plan": "x\n" });
  assert.deepEqual(move("One/Plan", { title: "Schedule" }).changed, ["One/Workbench"]);
  assert.equal(read("One/Workbench"), links("Schedule.md"));
  assert.equal(read("Two/Workbench"), links("Plan.md"));
});

test("an older doors block, and Windows line ends, are written back as they were", () => {
  const doors = block("widget: doors", "- My plan | Plan.md", "- Question bank | https://example.com").replaceAll("\n", "\r\n");
  const { read, move } = setup({ "Study/Workbench": doors, "Study/Plan": "x\n" });
  move("Study/Plan", { title: "Schedule" });
  assert.equal(read("Study/Workbench"), doors.replace("Plan.md", "Schedule.md"));
});

test("code and words that only look like a component are left alone", () => {
  const page = "The widget: links block.\n\n```\nwidget: links\n- Plan.md\n```\n\n- Plan.md\n\n" + block("widget: todos", "- Plan.md");
  const { read, move } = setup({ "Study/Notes": page, "Study/Plan": "x\n" });
  assert.deepEqual(move("Study/Plan", { title: "Schedule" }).changed, []);
  assert.equal(read("Study/Notes"), page);
});

/* A page's name can have a mark of a link's in it (`C# basics`) when another app made the file: a row says such a page by
 * its address (widget.ts `writeDoor`). */

const row = (target: string) => writeDoor({ name: "", to: { kind: "page", target } });

test("a row that leads to a page with a mark in its name follows it, taken back and done again too", () => {
  for (const name of ["C# basics", "x^2", "a|b", "Question[1]", "100% #1"]) {
    const before = links(`${row(name)} | pin`, `Mine | ${row(`Study/${name}`)}`, "100%23.md"), after = links("New name.md | pin", "Mine | Study/New name.md", "100%23.md");
    // Pages the name would be taken for, were it taken apart as a link's.
    const { read, move, flip } = setup({ "Study/Workbench": before, [`Study/${name}`]: "x\n", "Study/C": "x\n", "Study/x": "x\n", "Study/b": "x\n", "Study/100%23": "x\n" });
    move(`Study/${name}`, { title: "New name" });
    assert.equal(read("Study/Workbench"), after, name);
    flip();
    assert.equal(read("Study/Workbench"), before, name);
    flip(true);
    assert.equal(read("Study/Workbench"), after, name);
  }
});

test("a page with a mark in its name, moved with the name it has, or under a page renamed, is still found", () => {
  const { read, move } = setup({ "Study/Workbench": links(row("C# basics"), row("Handouts/a|b")), "Study/C# basics": "x\n", "Study/Handouts": "x\n", "Study/Handouts/a|b": "x\n", "Elsewhere": "x\n", "Old/C# basics": "x\n" });
  move("Study/C# basics", { parent: "Elsewhere" });
  assert.equal(read("Study/Workbench"), links(row("Elsewhere/C# basics"), row("Handouts/a|b")));
  move("Study/Handouts", { title: "Course" });
  assert.equal(read("Study/Workbench"), links(row("Elsewhere/C# basics"), row("Course/a|b")));
});

test("a folder with a mark in its name: the rows of its pages follow, by their path there or by the whole of it", () => {
  const { read, move } = setup({ "C# course/Workbench": links("Handouts/Lecture 4.md", "Cheatsheet.md"), "C# course/Handouts/Lecture 4": "x\n", "C# course/Cheatsheet": "x\n", "Old/Cheatsheet": "x\n", "One/Workbench": links(row("C# course/Cheatsheet")) });
  move("C# course/Cheatsheet", { title: "Crib sheet" });
  assert.equal(read("C# course/Workbench"), links("Handouts/Lecture 4.md", "Crib sheet.md"));
  assert.equal(read("One/Workbench"), links(row("C# course/Crib sheet")));
  move("C# course/Handouts", { title: "Slides" });
  assert.equal(read("C# course/Workbench"), links("Slides/Lecture 4.md", "Crib sheet.md"));
});

test("a row from before, on a page in a folder with a mark in its name, still leads where it led", () => {
  const { read, move } = setup({ "C# course/Workbench": links("Handouts/One.md"), "Handouts/One": "x\n", "C# course/Handouts/One": "x\n" });
  move("Handouts/One", { title: "Two" });
  assert.equal(read("C# course/Workbench"), links("Handouts/Two.md"));
});

test("a row to a page that is gone is never taken for the page its name begins with", () => {
  const cover = links(row("C# basics"), "C.md");
  const { read, move } = setup({ "Study/Workbench": cover, "Study/C": "x\n" });
  move("Study/C", { title: "C language" });
  assert.equal(read("Study/Workbench"), links(row("C# basics"), "C language.md"));
});

test("a row written by hand as a link says it, with a heading, still follows its page", () => {
  const { read, move } = setup({ "Study/Workbench": links("Study plan#Goal", "Study plan.md#Goal | pin", "[[Study plan#Goal]]", "C# basics.md"), "Study/Study plan": "x\n", "Study/C": "x\n", "Study/C# basics": "x\n" });
  move("Study/Study plan", { title: "Schedule" });
  move("Study/C", { title: "C language" });
  assert.equal(read("Study/Workbench"), links("Schedule.md", "Schedule.md | pin", "Schedule.md", "C language.md"));
});

test("a row that says the whole path keeps saying it: a page of the same name at the top is not taken for the one it led to", () => {
  const { read, move, flip } = setup({ "Study/Workbench": links("Study/Week.md | pin", "Week.md"), "Study/Week": "x\n", "Timetable": "x\n" });
  move("Study/Week", { title: "Timetable" });
  assert.equal(read("Study/Workbench"), links("Study/Timetable.md | pin", "Timetable.md"));
  flip();
  assert.equal(read("Study/Workbench"), links("Study/Week.md | pin", "Week.md"));
});

test("a row that is the whole path of one page is that page's, also where one of that path is under the folder", () => {
  const { read, move } = setup({ "Study/Workbench": links("Study/Week.md"), "Study/Week": "x\n", "Study/Study": "x\n", "Study/Study/Week": "x\n" });
  assert.deepEqual(move("Study/Study/Week", { title: "Day" }).changed, []);
  assert.deepEqual(move("Study/Week", { title: "Month" }).changed, ["Study/Workbench"]);
  assert.equal(read("Study/Workbench"), links("Study/Month.md"));
});
