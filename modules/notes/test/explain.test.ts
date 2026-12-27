/** Explaining a file on a page of its own (docs/design/notes-study.md 4): a CSV is given to the model as an overview
 * worked out here and a sample, other rows by number; a web page is kept as a text file; a page that holds only a
 * file is explained, not merged, and what is written must keep the one rule (outside the explained block, every line
 * points back to the file), told to the run twice, then held for the user. What Zirma explained is not the user's.
 * The model is a stand-in; every library is a temporary folder of made-up files. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimNextRun, CORE_MIGRATIONS, openTicket, openWorld, submitRun, withCoreContext, type World } from "@zirma/core";
import { jobProfiles } from "@zirma/module-kit";
import { createNotesModule, indexLibrary, missingOwn, readMaterialNow, tidyStates, unsourcedLines } from "../src/index.ts";
import { askTidy, TIDY_PROFILE, tidyStarted } from "../src/tidy.ts";
import { NOTE_MODULE } from "../src/follow.ts";
import { explainedLines, ownLines } from "../src/merge.ts";
import { findMaterial, keepWebPage, readMaterial } from "../src/material.ts";
import { parseCsv, profile as csvProfile, rowsText, sampleRows } from "../src/csv.ts";

const CSV = ["id,class,math,joined,note", ...Array.from({ length: 120 }, (_, i) => `${1000 + i},${(i % 3) + 1},${40 + (i % 61)},2024-09-${String((i % 28) + 1).padStart(2, "0")},${i === 7 ? '"transferred, resit"' : ""}`)].join("\n");

test("a CSV is read here: its delimiter, header and quoted cells; each column's kind and numbers; a sample; rows by number", () => {
  const table = parseCsv(CSV);
  assert.deepEqual(table.header, ["id", "class", "math", "joined", "note"]);
  assert.equal(table.rows.length, 120);
  assert.equal(table.rows[7][4], "transferred, resit");
  const said = csvProfile(table, "grades.csv");
  assert.match(said, /grades\.csv: 120 rows, 5 columns/);
  assert.match(said, /- math: numbers; least 40, greatest 100/);
  assert.match(said, /- joined: dates; from 2024-09-01 to 2024-09-28/);
  assert.match(said, /- note: text, 119 empty/);
  const sample = sampleRows(table);
  assert.ok(sample.length <= 50 && sample[0] === 1 && sample.at(-1) === 120);
  assert.equal(rowsText(table, [8]), "row 8: id = 1007; class = 2; math = 47; joined = 2024-09-08; note = transferred, resit");
  assert.deepEqual(parseCsv("a;b\n1;2\n3;4").header, ["a", "b"], "a semicolon is found");
  assert.deepEqual(parseCsv("1,2\n3,4").header, ["1", "2"], "no header: columns by their place");
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "zirma-explain-test-"));
  const module = createNotesModule({ defaultRoot: root, readPdf: async (bytes) => { const pages = Buffer.from(bytes).toString("utf8").replace(/^%PDF\n?/, "").split("\f"); return { pages, total: pages.length }; } });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify("en"));
  const { library, id } = module.library(world);
  mkdirSync(join(root, "Reading papers"), { recursive: true });
  mkdirSync(join(root, "Attachments"), { recursive: true });
  writeFileSync(join(root, "Reading papers.md"), "Papers I want to understand.\n");
  writeFileSync(join(root, "Attachments", "grades.csv"), CSV);
  writeFileSync(join(root, "Attachments", "attention.pdf"), "%PDF\nAttention Is All You Need, cover\fSelf-attention: each word looks directly at every other word\fMulti-head attention: several sets of attention at once");
  indexLibrary(world, library);
  const tools = jobProfiles(world, [module])[TIDY_PROFILE].tools;
  let n = 0;
  const as = (run: string, name: string, params: Record<string, unknown>) =>
    String(withCoreContext({ actor: "alfred", run: { id: run, owner: "test" } }, () => tools.find((one) => one.name === name)!.execute(params, new AbortController().signal)));
  const newRun = () => {
    const run = submitRun(world, { requestId: `run-${++n}`, goal: "explain", profile: TIDY_PROFILE }).run.id;
    assert.equal(claimNextRun(world, "test")?.id, run, "the executor takes up this run");
    return run;
  };
  return { root, world, library, libraryId: id, as, newRun };
}

test("a table is read as its overview and sample; other rows by number; a model never gets the whole table", async () => {
  const { world, library, libraryId } = setup();
  const file = (await readMaterialNow(world, library, libraryId, "Attachments/grades.csv", undefined))!;
  assert.deepEqual([file.kind, file.state, file.pages, file.cols], ["table", "read", 120, 5]);
  const read = readMaterial(world, libraryId, file, { library });
  assert.match(read, /a table of 120 rows and 5 columns/);
  assert.match(read, /- math: numbers/);
  assert.match(read, /a sample of its rows:\nrow 1: id = 1000/);
  assert.match(read, /Cite a row as \[\[Attachments\/grades\.csv#row=N\|row N\]\]/);
  assert.doesNotMatch(read, /row 60:/, "not every row");
  assert.match(readMaterial(world, libraryId, file, { rows: "60-61", library }), /row 60: id = 1059[\s\S]*row 61:/);
  assert.equal(findMaterial(world, libraryId, "grades.csv")?.kind, "table");
});

test("a web page is kept as a text file with its address and when it was read, then read like any file", async () => {
  const { world, library, libraryId, root } = setup();
  const kept = await keepWebPage(world, library, libraryId, { url: "https://example.com/rag", page: "Reading papers", locale: "zh" },
    async (url) => ({ url, title: "What is RAG", text: "RAG first retrieves a few relevant passages, then writes an answer from them. If retrieval is wrong, so is the answer." }));
  assert.ok(kept.ok);
  assert.equal(kept.path, "Attachments/What is RAG.txt");
  const text = readFileSync(join(root, "Attachments", "What is RAG.txt"), "utf8");
  assert.match(text, /^https:\/\/example\.com\/rag\n读于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}\n\nWhat is RAG\n\nRAG first retrieves/);
  assert.equal(kept.file.state, "read");
  const failed = await keepWebPage(world, library, libraryId, { url: "https://example.com/x", page: null, locale: "en" }, async () => { throw new Error("blocked"); });
  assert.deepEqual(failed, { ok: false, reason: "unreadable" });
});

const EXPLAINED = (file: string) => [
  `![[attention.pdf]]`, "", "## In one line", "", `- The Transformer uses only attention [[${file}#page=1|p.1]]`, "", "## Key points", "",
  `- Self-attention lets each word see every other word [[${file}#page=2|p.2]]`, "",
  "> [!explain] Explained", "> Like a room of people in a circle, where anyone can ask anyone.", "> \"Multi-head\" is like running several small groups at once.", "",
].join("\n");

test("a page holding only a file is explained: told the rules and the user's words; a line without a source is sent back, fixed, written", async () => {
  const { world, library, libraryId, root, as, newRun } = setup();
  writeFileSync(join(root, "Reading papers", "Attention.md"), "![[attention.pdf]]\n");
  indexLibrary(world, library);
  const file = (await readMaterialNow(world, library, libraryId, "Attachments/attention.pdf", (async (bytes: Uint8Array) => { const pages = Buffer.from(bytes).toString("utf8").replace(/^%PDF\n?/, "").split("\f"); return { pages, total: pages.length }; }) as never))!;
  const asked = askTidy(world, library, { page: "Reading papers/Attention", fp: library.read("Reading papers/Attention")!.fp, material: file }, "zh");
  assert.ok(asked.ok);
  assert.match(asked.goal, /^Explain the file Attachments\/attention\.pdf \(a PDF of 3 pages\)/);
  assert.match(asked.goal, /> \[!explain\] 讲解/);
  assert.match(asked.goal, /<explain_rules>\n先一句话说这是什么/);
  const run = newRun();
  tidyStarted(world, asked, openTicket(world, { module: NOTE_MODULE, job: "tidy", subject: asked.permit.page, run }).id);
  // A line of its own outside the block: sent back, twice at most.
  const loose = EXPLAINED(file.path).replace("## Key points", "## Key points\n\n- This one matters");
  assert.match(as(run, "note_tidy", { text: loose }), /^Not written yet: 1 line outside the explained block does not end with a source[\s\S]*"- This one matters"/);
  assert.match(as(run, "note_tidy", { text: EXPLAINED(file.path).replace("#page=2|p.2", "#page=999|p.999") }), /^Not written yet: 1 line/);
  assert.match(as(run, "note_tidy", { text: EXPLAINED(file.path) }), /^Written/);
  assert.equal(readFileSync(join(root, "Reading papers", "Attention.md"), "utf8"), EXPLAINED(file.path).replace(/\n+$/, "\n"));
  assert.equal(tidyStates(world).find((one) => one.id === asked.id)?.mode, "explain");
});

test("a page that keeps a line without a source after being told twice is held, not written", async () => {
  const { world, library, libraryId, root, as, newRun } = setup();
  writeFileSync(join(root, "Reading papers", "Attention.md"), "![[attention.pdf]]\n");
  indexLibrary(world, library);
  const file = findMaterial(world, libraryId, "attention.pdf") ?? (await readMaterialNow(world, library, libraryId, "Attachments/attention.pdf", (async () => ({ pages: ["one", "two", "three ".repeat(10)], total: 3 })) as never))!;
  const asked = askTidy(world, library, { page: "Reading papers/Attention", fp: library.read("Reading papers/Attention")!.fp, material: file }, "en");
  assert.ok(asked.ok);
  const run = newRun();
  tidyStarted(world, asked, openTicket(world, { module: NOTE_MODULE, job: "tidy", subject: asked.permit.page, run }).id);
  const loose = EXPLAINED(file.path) + "- A line with no source\n";
  as(run, "note_tidy", { text: loose });
  as(run, "note_tidy", { text: loose });
  assert.match(as(run, "note_tidy", { text: loose }), /^Not written: 1 lines still have no source/);
  assert.equal(readFileSync(join(root, "Reading papers", "Attention.md"), "utf8"), "![[attention.pdf]]\n");
  const state = tidyStates(world).find((one) => one.id === asked.id)!;
  assert.deepEqual([state.state, state.altered, state.mode], ["held", 1, "explain"]);
});

test("what Zirma explained is not the user's: a later merge may rewrite it; lines outside it are checked", () => {
  const page = `- A line of my own\n\n${EXPLAINED("Attachments/attention.pdf")}`;
  assert.deepEqual(explainedLines(page).filter((one) => one.explained).length, 3);
  // Headings carry no source, so they count as the user's (a later merge keeps them); the explained block does not.
  assert.deepEqual(ownLines(page), ["A line of my own", "In one line", "Key points"]);
  assert.deepEqual(missingOwn(page, "- A line of my own\n## In one line\n## Key points\n> [!explain] Explained\n> A different analogy\n"), []);
  assert.deepEqual(unsourcedLines(EXPLAINED("Attachments/attention.pdf"), "Attachments/attention.pdf"), []);
  assert.deepEqual(unsourcedLines(`- A line [[attention.pdf#page=2|p.2]]\n- One from another file [[other.pdf#page=1|p.1]]\n`, "Attachments/attention.pdf"), ["- One from another file [[other.pdf#page=1|p.1]]"]);
});

test("a page Zirma explained, given its file again, is tidied with it, not explained over (no explaining again, writing-style.md v0.4)", async () => {
  const { world, library, libraryId, root } = setup();
  const file = (await readMaterialNow(world, library, libraryId, "Attachments/attention.pdf", (async (bytes: Uint8Array) => { const pages = Buffer.from(bytes).toString("utf8").replace(/^%PDF\n?/, "").split("\f"); return { pages, total: pages.length }; }) as never))!;
  writeFileSync(join(root, "Reading papers", "Attention.md"), EXPLAINED(file.path));
  indexLibrary(world, library);
  const merged = askTidy(world, library, { page: "Reading papers/Attention", fp: library.read("Reading papers/Attention")!.fp, material: file }, "en");
  assert.ok(merged.ok);
  assert.match(merged.goal, /^Tidy the page/);
});

test("a run is given the rules that apply to it, never both: explaining gets the way of explaining, tidying the way of shaping a page", async () => {
  const { world, library, libraryId, root } = setup();
  const file = (await readMaterialNow(world, library, libraryId, "Attachments/attention.pdf", (async (bytes: Uint8Array) => { const pages = Buffer.from(bytes).toString("utf8").replace(/^%PDF\n?/, "").split("\f"); return { pages, total: pages.length }; }) as never))!;
  // The job's own instructions name neither: they are the same for every run of it.
  const instructions = jobProfiles(world, [createNotesModule({ defaultRoot: root })])[TIDY_PROFILE].instructions;
  assert.doesNotMatch(instructions, /Write in the language of the material|<explain_rules>/);
  writeFileSync(join(root, "Reading papers", "Attention.md"), "![[attention.pdf]]\n");
  writeFileSync(join(root, "Reading papers", "Mine.md"), "- A line I noted in class\n\n![[attention.pdf]]\n");
  indexLibrary(world, library);
  const explain = askTidy(world, library, { page: "Reading papers/Attention", fp: library.read("Reading papers/Attention")!.fp, material: file }, "en");
  assert.ok(explain.ok);
  assert.match(explain.goal, /<explain_rules>[\s\S]*Write in English/);
  assert.doesNotMatch(explain.goal, /Write in the language of the material/, "not the tidy rules, which would say otherwise about the language");
  const merge = askTidy(world, library, { page: "Reading papers/Mine", fp: library.read("Reading papers/Mine")!.fp, material: file }, "en");
  assert.ok(merge.ok);
  assert.match(merge.goal, /Write in the language of the material/);
  assert.doesNotMatch(merge.goal, /<explain_rules>/);
});
