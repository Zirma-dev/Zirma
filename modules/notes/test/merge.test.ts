/** Tidying a page of the user's own notes with a file, or with words just pasted in (docs/design/notes-study.md 3):
 * the run may read that one file, and what it writes goes in only if every line of the user's is still there word for
 * word; otherwise it waits for their look. Lines from the file end in a link to its page. All of it is code, so a
 * stand-in hands in the model's page. Every library is a temporary folder of made-up pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimNextRun, CORE_MIGRATIONS, openTicket, openWorld, submitRun, withCoreContext, type World } from "@zirma/core";
import { jobProfiles } from "@zirma/module-kit";
import { createNotesModule, indexLibrary, missingOwn, readMaterialNow, startTidy, tidyStates, type ReadPdf } from "../src/index.ts";
import { applyHeld, askTidy, TIDY_PROFILE, tidyStarted, undoTidy } from "../src/tidy.ts";
import { NOTE_MODULE } from "../src/follow.ts";
import { lineWords, ownLines } from "../src/merge.ts";

const MINE = "- Find a line between the two classes, as far from both as possible\n- margin = 2/||w||  ??why this one\n- A larger γ makes the RBF kernel smoother\n- Homework 6 is due next Wednesday\n\n![[Lecture 20 slides.pdf]]\n";
const FILE = "Attachments/Lecture 20 slides.pdf";
const src = (page: number) => `[[${FILE}#page=${page}|p.${page}]]`;
/** What a good merge hands in: the user's four lines, word for word, under headings; the slides' lines with sources. */
const MERGED = [
  "![[Lecture 20 slides.pdf]]", "", "## Margin", "",
  "- Find a line between the two classes, as far from both as possible",
  `- The hyperplane is w·x + b = 0 ${src(3)}`,
  "- margin = 2/||w||  ??why this one",
  `  - On a support vector |w·x+b| = 1, so each side is 1/‖w‖ ${src(2)}`,
  "", "## Kernels", "",
  "- A larger γ makes the RBF kernel smoother",
  `  - Disagrees: the slides say a larger γ bends the boundary more ${src(3)}`,
  "", "## Other", "", "- Homework 6 is due next Wednesday", "",
].join("\n");

const fakePdf: ReadPdf = async (bytes) => {
  const text = Buffer.from(bytes).toString("utf8");
  if (text.startsWith("%SCAN")) return { pages: [""], total: 1 };
  const pages = text.replace(/^%PDF\n?/, "").split("\f");
  return { pages, total: pages.length };
};
const SLIDES = `%PDF\nLecture 20 Support vector machines, course cover\fThe hyperplane w·x + b = 0 separates the two classes\fMargin: the distance from a point to the hyperplane is |w·x+b| / ‖w‖`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), "zirma-merge-test-"));
  const module = createNotesModule({ defaultRoot: root, readPdf: fakePdf });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify("en"));
  const { library, id } = module.library(world);
  mkdirSync(join(root, "Machine learning"), { recursive: true });
  mkdirSync(join(root, "Attachments"), { recursive: true });
  writeFileSync(join(root, "Machine learning", "Lecture 20.md"), MINE);
  writeFileSync(join(root, ...FILE.split("/")), SLIDES);
  writeFileSync(join(root, "Attachments", "scan.pdf"), "%SCAN");
  indexLibrary(world, library);
  const tools = jobProfiles(world, [module])[TIDY_PROFILE].tools;
  const tool = (name: string) => tools.find((one) => one.name === name)!;
  let n = 0;
  const newRun = (goal = "tidy") => {
    const run = submitRun(world, { requestId: `run-${++n}`, goal, profile: TIDY_PROFILE }).run.id;
    assert.equal(claimNextRun(world, "test")?.id, run, "the executor takes up this run");
    return run;
  };
  const as = (run: string, name: string, params: Record<string, unknown>) =>
    String(withCoreContext({ actor: "alfred", run: { id: run, owner: "test" } }, () => tool(name).execute(params, new AbortController().signal)));
  const page = "Machine learning/Lecture 20";
  const file = () => readFileSync(join(root, "Machine learning", "Lecture 20.md"), "utf8");
  return { root, world, library, libraryId: id, module, page, file, newRun, as };
}

test("the user's lines are the ones that do not come from a file; marks around them may change, words may not", () => {
  assert.deepEqual(ownLines(MINE), ["Find a line between the two classes, as far from both as possible", "margin = 2/||w|| ??why this one", "A larger γ makes the RBF kernel smoother", "Homework 6 is due next Wednesday"]);
  assert.equal(lineWords("  - [ ] ## not a heading"), "## not a heading");
  assert.equal(lineWords("### Margin"), "Margin");
  assert.equal(lineWords("> - A quoted line"), "A quoted line");
  // Moved under headings, indented, made a to-do: still theirs, word for word.
  assert.deepEqual(missingOwn(MINE, MERGED), []);
  assert.deepEqual(missingOwn(MINE, MERGED.replace("- Homework 6 is due next Wednesday", "1. Homework 6 is due next Wednesday")), []);
  // Reworded, given a source, or dropped: not theirs any more.
  assert.deepEqual(missingOwn(MINE, MERGED.replace("A larger γ makes the RBF kernel smoother", "A larger γ makes the RBF kernel bendier")), ["A larger γ makes the RBF kernel smoother"]);
  assert.deepEqual(missingOwn(MINE, MERGED.replace("- Homework 6 is due next Wednesday", `- Homework 6 is due next Wednesday ${src(30)}`)), ["Homework 6 is due next Wednesday"]);
  assert.deepEqual(missingOwn(MINE, MERGED.replace("- Find a line between the two classes, as far from both as possible\n", "")), ["Find a line between the two classes, as far from both as possible"]);
  // A file pasted at the end of a line of theirs: the line is still theirs, and the file may move to the top.
  assert.deepEqual(ownLines("- Homework 6 is due next Wednesday![[Lecture 20 slides.pdf]]\n"), ["Homework 6 is due next Wednesday"]);
  assert.deepEqual(missingOwn("- Homework 6 is due next Wednesday![[Lecture 20 slides.pdf]]\n", "![[Lecture 20 slides.pdf]]\n\n- Homework 6 is due next Wednesday\n"), []);
  // A line said twice must be there twice.
  assert.deepEqual(missingOwn("- Same line\n- Same line\n", "- Same line\n"), ["Same line"]);
  // Lines from a file, and words just pasted in, may change.
  assert.deepEqual(missingOwn(`- Mine\n- An old line from the slides ${src(2)}\n`, "- Mine\n"), []);
  assert.deepEqual(missingOwn("- Mine\nFirst pasted line\nSecond pasted line\n", "- Mine\n## Pasted\n- The first and second lines joined\n", "First pasted line\nSecond pasted line"), []);
});

test("merging with a file: the run is told the file and may read it, and only it; a page that keeps every line of the user's is written", async () => {
  const { world, library, libraryId, page, file, newRun, as } = setup();
  const material = await readMaterialNow(world, library, libraryId, FILE, fakePdf);
  assert.equal(material?.state, "read");
  const asked = askTidy(world, library, { page, fp: library.read(page)!.fp, material: material! }, "zh");
  assert.ok(asked.ok);
  assert.match(asked.goal, /with the file Attachments\/Lecture 20 slides\.pdf \(a PDF of 3 pages\)/);
  assert.match(asked.goal, /note_material_read/);
  assert.match(asked.goal, /\[\[path\/to\/file\.pdf#page=N\|p\.N\]\]/);
  assert.match(asked.goal, /对不上：/);
  const run = newRun();
  tidyStarted(world, asked, openTicket(world, { module: NOTE_MODULE, job: "tidy", subject: asked.permit.page, run }).id);

  const read = as(run, "note_material_read", { pages: "2-3" });
  assert.match(read, /\[p\.2\]\nThe hyperplane/);
  assert.doesNotMatch(read, /\[p\.1\]/);
  // Another run, or one without a file on its permit, reads nothing.
  assert.match(as(newRun(), "note_material_read", {}), /not asked to merge a file/);

  const badSources = MERGED.replace(src(2), src(999)).replace(src(3), "");
  assert.match(as(run, "note_tidy", { text: badSources }), /^Not written yet: 2 lines/);
  assert.equal(file(), MINE);
  assert.match(as(run, "note_tidy", { text: MERGED }), /^Written/);
  assert.equal(file(), MERGED.replace(/\n+$/, "\n"));
  const state = tidyStates(world).find((one) => one.id === asked.id)!;
  assert.deepEqual([state.state, state.material, state.own, state.changed], ["done", FILE, 4, true]);
  // And it can be taken back, to the page as it was.
  assert.ok(undoTidy(world, library, asked.id).ok);
  assert.equal(file(), MINE);
});

test("a merge that changed a line of the user's is not written: it waits, saying how many, and goes in only on their yes", async () => {
  const { world, library, libraryId, page, file, newRun, as } = setup();
  const material = (await readMaterialNow(world, library, libraryId, FILE, fakePdf))!;
  const asked = askTidy(world, library, { page, fp: library.read(page)!.fp, material }, "en");
  assert.ok(asked.ok);
  const run = newRun();
  tidyStarted(world, asked, openTicket(world, { module: NOTE_MODULE, job: "tidy", subject: asked.permit.page, run }).id);
  const said = as(run, "note_tidy", { text: MERGED.replace("A larger γ makes the RBF kernel smoother", "A larger γ makes the RBF boundary bendier") });
  assert.match(said, /^Not written: 1 of the user's lines/);
  assert.equal(file(), MINE);
  const state = tidyStates(world).find((one) => one.id === asked.id)!;
  assert.deepEqual([state.state, state.altered], ["held", 1]);
  assert.ok(applyHeld(world, library, asked.id).ok);
  assert.match(file(), /boundary bendier/);
});

test("words pasted into a page with notes are merged the same way: the pasted lines may change, the user's may not", () => {
  const { world, library, page, file, newRun, as } = setup();
  const pasted = "From the teacher: soft margin\nSlack variable ξ allows crossing the margin\n" + "Extra text.\n".repeat(2200) + "The last line";
  writeFileSync(join(library.root, "Machine learning", "Lecture 20.md"), `${MINE}${pasted}\n`);
  indexLibrary(world, library);
  // Long words on tidying a user saved before v0.4 (writing-style.md) still go along.
  world.db.prepare("INSERT INTO note_rules (one, tidy, at) VALUES (1, ?, ?)").run("Keep terms.\n".repeat(420), "2026-01-01T00:00:00Z");
  const asked = askTidy(world, library, { page, fp: library.read(page)!.fp, pasted }, "en");
  assert.ok(asked.ok);
  assert.doesNotMatch(asked.goal, /<pasted>/);
  assert.match(asked.goal, /note_material_read/);
  const run = newRun(asked.goal);
  tidyStarted(world, asked, openTicket(world, { module: NOTE_MODULE, job: "tidy", subject: asked.permit.page, run }).id);
  assert.match(as(run, "note_material_read", {}), /<pasted>\nFrom the teacher: soft margin/);
  assert.match(as(run, "note_material_read", {}), /Read more with offset: 20000/);
  assert.match(as(run, "note_material_read", { offset: 20_000 }), /The last line\n<\/pasted>$/);
  assert.match(as(newRun(), "note_material_read", {}), /not asked to merge a file/);
  assert.match(as(run, "note_tidy", { text: `${MERGED}\n## Soft margin\n\n- Slack variable ξ allows crossing the margin (from the teacher)\n` }), /^Written/);
  assert.match(file(), /## Soft margin/);
  assert.equal(tidyStates(world).find((one) => one.id === asked.id)?.own, 4);
});

test("a scan, or a file that is not there, is not sent: the press says why", async () => {
  const { world, library, libraryId, page } = setup();
  const scan = await readMaterialNow(world, library, libraryId, "Attachments/scan.pdf", fakePdf);
  assert.equal(scan?.state, "scan");
  const host = { webOn: false, startJob: () => { throw new Error("no run should start"); } };
  const input = { library: libraryId, id: page, fp: library.read(page)!.fp };
  assert.deepEqual(startTidy(world, { library, id: libraryId }, { ...input, material: scan }, host), { ok: false, reason: "unreadable" });
  assert.deepEqual(startTidy(world, { library, id: libraryId }, { ...input, material: null }, host), { ok: false, reason: "gone" });
  assert.equal(await readMaterialNow(world, library, libraryId, "Attachments/nope.pdf", fakePdf), null);
});
