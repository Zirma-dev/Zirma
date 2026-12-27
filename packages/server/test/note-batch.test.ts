/** A batch of files put on a course's page, one page each (docs/design/notes-study.md 4), on a home node: the first
 * file is started at once, each next one the moment the run before it ends, never two at a time. A file matched to a
 * page the user has is merged into it; a scan gets its page and is not read. The pages come in the list's order.
 * Stop keeps what is done; go on takes up the rest; taking it back puts the made pages in the trash and takes back
 * the merge, and leaves the files. The engine is a stand-in for the model; the "PDFs" are read by a stand-in reader. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnginePort } from "@zirma/core";
import { batchStates, createNotesModule, indexLibrary, listPages, nextBatchRun, readMaterialNow, retryItem, startBatch, stopBatch, resumeBatch, undoBatch, type ReadPdf } from "@zirma/module-notes";
import { openHome } from "../src/index.ts";
import { hostModules, startJob } from "../src/module-host.ts";

const fakePdf: ReadPdf = async (bytes) => {
  const text = Buffer.from(bytes).toString("utf8");
  if (text.startsWith("%SCAN")) return { pages: [""], total: 1 };
  const pages = text.replace(/^%PDF\n?/, "").split("\f");
  return { pages, total: pages.length };
};
const deck = (topic: string) => `%PDF\n${topic}: course cover, Machine learning, autumn 2026\f${topic}: the first point, explained clearly, with a formula and its derivation\f${topic}: the second point and an example, the homework is on the last page`;

function setup(engine: EnginePort) {
  const root = mkdtempSync(join(tmpdir(), "zirma-batch-notes-"));
  const notes = createNotesModule({ defaultRoot: root, readPdf: fakePdf });
  const home = openHome({ dataDir: mkdtempSync(join(tmpdir(), "zirma-batch-")), engine, modules: [notes] });
  const stop = hostModules(home);
  const { library, id } = notes.library(home.world);
  mkdirSync(join(root, "Machine learning"), { recursive: true });
  mkdirSync(join(root, "Attachments"), { recursive: true });
  writeFileSync(join(root, "Machine learning.md"), "Classes on Tuesday and Thursday.\n");
  writeFileSync(join(root, "Machine learning", "Lecture 3 Linear regression.md"), "- Least squares: the smallest sum of squared errors\n");
  for (const [name, text] of Object.entries({
    "Lecture 01 Introduction.pdf": deck("Introduction"), "L03-linear-regression.pdf": deck("Linear regression"), "Lecture 07 Neural networks.pdf": "%SCAN", "lecture12_pca.pdf": deck("Principal components"),
  })) writeFileSync(join(root, "Attachments", name), text);
  indexLibrary(home.world, library);
  const items = [
    { path: "Attachments/Lecture 01 Introduction.pdf", title: "Lecture 1 Introduction" },
    { path: "Attachments/L03-linear-regression.pdf", title: "Lecture 3 Linear regression", into: "Machine learning/Lecture 3 Linear regression" },
    { path: "Attachments/Lecture 07 Neural networks.pdf", title: "Lecture 7 Neural networks" },
    { path: "Attachments/lecture12_pca.pdf", title: "Lecture 12 Principal components" },
  ];
  /** The press on start, as the notes' own address answers it. */
  const press = async () => {
    for (const item of items) await readMaterialNow(home.world, library, id, item.path, fakePdf);
    const started = startBatch(home.world, library, { parent: "Machine learning", items });
    assert.ok(started.ok);
    const run = nextBatchRun(home.world, library, id, "en");
    if (run) startJob(home, notes.id, "tidy", run);
    return started.id;
  };
  /** Waits until `until` holds. While a run is held on purpose the node is never idle, so `idle: false` only looks. */
  const settle = async (until: () => boolean, options: { idle?: boolean } = {}) => {
    for (let i = 0; i < 300; i++) {
      if (options.idle !== false) await home.idle();
      if (until()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(`not settled: ${JSON.stringify(batchStates(home.world))}`);
  };
  return { root, home, notes, library, libraryId: id, press, settle, close: () => { stop(); home.close(); } };
}

/** The stand-in: writes the page from the file it was given (keeping the user's lines when there are some). Counts
 * runs going at once. */
function standIn(options: { hold?: () => Promise<void> } = {}) {
  let going = 0, most = 0;
  const goals: string[] = [];
  const engine: EnginePort = {
    async submit(request) {
      going++; most = Math.max(most, going);
      try {
        goals.push(request.goal);
        await options.hold?.();
        const path = /the file (.+?) \(a PDF/.exec(request.goal)![1];
        const page = /\[\[(.+?)\]\]/.exec(request.goal)![1];
        const read = request.tools.find((tool) => tool.name === "note_read")!;
        const mine = String(await read.execute({ page }, new AbortController().signal)).split("\n").filter((line) => line.startsWith("- "));
        const text = [`![[${path.split("/").pop()}]]`, "", "## What this lecture covers", "", ...mine, `- First point [[${path}#page=2|p.2]]`, ""].join("\n");
        const tidy = request.tools.find((tool) => tool.name === "note_tidy")!;
        return { reply: String(await tidy.execute({ text }, new AbortController().signal)) };
      } finally { going--; }
    },
  };
  return { engine, goals, most: () => most };
}

test("one page per file, one file at a time, in the list's order; a matched page is merged into; a scan is kept unread", async () => {
  const model = standIn();
  const { root, home, press, settle, close } = setup(model.engine);
  try {
    await press();
    await settle(() => batchStates(home.world)[0]?.state === "done");
    assert.equal(model.most(), 1, "never two files at a time");
    assert.equal(model.goals.length, 3, "three files read; the scan is not");
    assert.match(model.goals[0], /^Explain the file Attachments\/Lecture 01 Introduction\.pdf .*on the page \[\[Machine learning\/Lecture 1 Introduction\]\]/, "a new page: the file explained");
    assert.match(model.goals[1], /^Tidy the page \[\[Machine learning\/Lecture 3 Linear regression\]\] of the user's notes with the file/, "a matched page: merged");
    const [state] = batchStates(home.world);
    assert.deepEqual({ made: state.made, tidied: state.tidied, unread: state.unread, failed: state.failed, finished: state.finished, total: state.total },
      { made: 3, tidied: 1, unread: 1, failed: 0, finished: 4, total: 4 });
    // The pages, under the course, in the list's order (the page the user had keeps its place in it).
    const under = listPages(home.world).filter((page) => page.parent === "Machine learning").sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).map((page) => page.title);
    assert.deepEqual(under, ["Lecture 1 Introduction", "Lecture 3 Linear regression", "Lecture 7 Neural networks", "Lecture 12 Principal components"]);
    assert.match(readFileSync(join(root, "Machine learning", "Lecture 1 Introduction.md"), "utf8"), /First point \[\[Attachments\/Lecture 01 Introduction\.pdf#page=2\|p\.2\]\]/);
    assert.match(readFileSync(join(root, "Machine learning", "Lecture 3 Linear regression.md"), "utf8"), /- Least squares: the smallest sum of squared errors/);
    assert.equal(readFileSync(join(root, "Machine learning", "Lecture 7 Neural networks.md"), "utf8"), "![[Lecture 07 Neural networks.pdf]]\n", "the scan's page only holds it");
  } finally { close(); }
});

test("stop keeps what is done and lets the rest wait; go on takes them up; taking it back trashes the made pages, undoes the merge, keeps the files", async () => {
  let gate: (() => void) | null = null;
  const model = standIn({ hold: () => new Promise((resolve) => { gate = resolve; }) });
  const { root, home, library, libraryId, press, settle, close } = setup(model.engine);
  try {
    const id = await press();
    await settle(() => model.goals.length === 1, { idle: false });
    gate!();
    await settle(() => model.goals.length === 2, { idle: false });
    // Stopped while the second file (the merge) is being worked on: it is let go, and waits.
    const stopped = stopBatch(home.world, id);
    assert.ok(stopped.ok);
    const held = gate!;
    gate = null;
    held();
    await settle(() => batchStates(home.world)[0]?.state === "stopped");
    assert.equal(nextBatchRun(home.world, library, libraryId, "en"), null, "nothing starts while stopped");
    assert.equal(batchStates(home.world)[0].finished, 1);
    assert.ok(!readFileSync(join(root, "Machine learning", "Lecture 3 Linear regression.md"), "utf8").includes("p.2"), "the merge let go wrote nothing");

    assert.ok(resumeBatch(home.world, id).ok);
    // The merge, then the last deck (the scan has no run).
    for (let i = 0; i < 2; i++) { await settle(() => !!gate, { idle: false }); const go = gate!; gate = null; go(); }
    await settle(() => batchStates(home.world)[0]?.state === "done");
    assert.ok(readFileSync(join(root, "Machine learning", "Lecture 3 Linear regression.md"), "utf8").includes("p.2"));

    const undone = undoBatch(home.world, library, id);
    assert.deepEqual(undone, { ok: true, pages: 3, conflicts: [] });
    assert.deepEqual(readdirSync(join(root, "Machine learning")), ["Lecture 3 Linear regression.md"]);
    assert.equal(readFileSync(join(root, "Machine learning", "Lecture 3 Linear regression.md"), "utf8"), "- Least squares: the smallest sum of squared errors\n");
    assert.ok(existsSync(join(root, "Attachments", "Lecture 01 Introduction.pdf")), "the files stay");
    assert.equal(batchStates(home.world).length, 0);
  } finally { (gate as (() => void) | null)?.(); close(); }
});

test("batch undo keeps edited and independently created pages, reports conflicts, and can retry", async () => {
  const model = standIn();
  const { root, home, library, press, settle, close } = setup(model.engine);
  try {
    const id = await press();
    await settle(() => batchStates(home.world)[0]?.state === "done");
    const full = (page: string) => join(root, "Machine learning", page);
    const merge = full("Lecture 3 Linear regression.md");
    const merged = readFileSync(merge, "utf8");
    writeFileSync(merge, merged.replace("First point", "The point I added"));
    const edited = full("Lecture 1 Introduction.md");
    const original = readFileSync(edited, "utf8");
    writeFileSync(edited, original + "- My addition\n");
    const nested = full("Lecture 7 Neural networks");
    mkdirSync(nested);
    writeFileSync(join(nested, "My notes.md"), "Written later.\n");
    const partial = undoBatch(home.world, library, id);
    assert.deepEqual(partial, { ok: true, pages: 1, conflicts: ["Lecture 1 Introduction", "Lecture 3 Linear regression", "Lecture 7 Neural networks"] });
    assert.match(readFileSync(merge, "utf8"), /The point I added/);
    assert.match(readFileSync(edited, "utf8"), /My addition/);
    assert.ok(existsSync(join(nested, "My notes.md")));
    assert.equal(batchStates(home.world)[0]?.state, "done", "the batch still offers undo");
    writeFileSync(merge, merged);
    writeFileSync(edited, original);
    assert.deepEqual(undoBatch(home.world, library, id), { ok: true, pages: 1, conflicts: ["Lecture 7 Neural networks"] });
    assert.match(readFileSync(merge, "utf8"), /^- Least squares: the smallest sum of squared errors\n$/);
    assert.ok(existsSync(join(nested, "My notes.md")));
  } finally { close(); }
});

test("files dropped and not used go to the trash, never pages", async () => {
  const { root, notes, home, close } = setup(standIn().engine);
  try {
    const op = notes.ops.find((one) => one.name === "note.files_trash")!;
    const answer = op.run(home.world, { paths: ["Attachments/Lecture 01 Introduction.pdf", "Machine learning.md", "Attachments/nope.pdf"] }) as { trashed: number };
    assert.equal(answer.trashed, 1);
    assert.ok(!existsSync(join(root, "Attachments", "Lecture 01 Introduction.pdf")));
    assert.ok(existsSync(join(root, "Machine learning.md")));
    assert.ok(readdirSync(join(root, ".trash"), { recursive: true }).some((name) => String(name).endsWith("Lecture 01 Introduction.pdf")));
  } finally { close(); }
});

test("the queue says how each file stands; a failed one is tried again on its own page; files put on a page whose batch is going join its queue", async () => {
  let failOnce = true;
  const model = standIn({ hold: async () => { if (failOnce) { failOnce = false; throw new Error("the model went away"); } } });
  const { root, home, library, libraryId, press, settle, close } = setup(model.engine);
  try {
    const id = await press();
    // Files put on the same page while it runs: the same batch, one more in its queue.
    writeFileSync(join(root, "Attachments", "L15-clustering.pdf"), deck("Clustering"));
    await readMaterialNow(home.world, library, libraryId, "Attachments/L15-clustering.pdf", fakePdf);
    const more = startBatch(home.world, library, { parent: "Machine learning", items: [{ path: "Attachments/L15-clustering.pdf", title: "Lecture 15 Clustering" }] });
    assert.deepEqual(more, { ok: true, id });
    await settle(() => batchStates(home.world)[0]?.state === "done");
    const [state] = batchStates(home.world);
    assert.equal(state.total, 5);
    assert.deepEqual(state.items.map((item) => [item.title, item.status, item.why ?? null]), [
      ["Lecture 1 Introduction", "failed", "run"], ["Lecture 3 Linear regression", "done", null], ["Lecture 7 Neural networks", "kept", null], ["Lecture 12 Principal components", "done", null], ["Lecture 15 Clustering", "done", null],
    ]);
    // Tried again: on the page made for it the first time, not a second one.
    const page = state.items[0].page!;
    assert.ok(retryItem(home.world, id, 0).ok);
    assert.throws(() => retryItem(home.world, id, 1), { name: "Refused", code: "state" }, "only a failed file");
    await settle(() => batchStates(home.world)[0]?.items[0].status === "done");
    assert.equal(batchStates(home.world)[0].items[0].page, page);
    assert.equal(listPages(home.world).filter((one) => one.title.startsWith("Lecture 1 Introduction")).length, 1);
    assert.match(readFileSync(join(root, "Machine learning", "Lecture 1 Introduction.md"), "utf8"), /First point/);
  } finally { close(); }
});

test("polling nextBatchRun while an item is still working does not rewrite note_batch.at", async () => {
  let held = true;
  let release: (() => void) | null = null;
  const model = standIn({ hold: () => held ? new Promise((resolve) => { held = false; release = resolve; }) : Promise.resolve() });
  const { home, library, libraryId, press, settle, close } = setup(model.engine);
  try {
    const id = await press();
    await settle(() => model.goals.length === 1, { idle: false });
    const before = home.world.db.prepare("SELECT at FROM note_batch WHERE id = ?").get(id)!.at;
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(nextBatchRun(home.world, library, libraryId, "en"), null);
    const after = home.world.db.prepare("SELECT at FROM note_batch WHERE id = ?").get(id)!.at;
    assert.equal(after, before);
    release!();
    await settle(() => batchStates(home.world)[0]?.state === "done");
  } finally { (release as (() => void) | null)?.(); close(); }
});
