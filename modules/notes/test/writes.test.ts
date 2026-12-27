/** The page writer (src/writes.ts; docs/design/notes-seams.md §3.2, §6): each write when the page changed after it
 * was read, when another app writes it in the very instant, and when the transaction is rolled back after writing;
 * then the file, the history and the index say the same. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld, type World } from "@zirma/core";
import { createNotesModule, createPage, indexLibrary, Library, listHistory, listPages } from "../src/index.ts";
import { trashPage } from "../src/domain.ts";
import { searchPages } from "../src/search.ts";
import { flipHistory } from "../src/history.ts";
import { fingerprint } from "../src/library.ts";
import { pageWrites, type PageWrites } from "../src/writes.ts";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "zirma-notes-writes-"));
  const module = createNotesModule({ defaultRoot: root });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  const { library, id } = module.library(world);
  const path = (page: string) => join(root, `${page}.md`);
  const write = (page: string, text: string) => { mkdirSync(join(path(page), ".."), { recursive: true }); writeFileSync(path(page), text); };
  const text = (page: string) => (existsSync(path(page)) ? readFileSync(path(page), "utf8") : null);
  /** `act` in a transaction; `fail` rolls it back after it wrote. */
  const inTx = <T>(act: (writes: PageWrites) => T, fail = false): T => world.tx(() => {
    const done = act(pageWrites(world, library));
    if (fail) throw new Error("later step failed");
    return done;
  });
  const rolledBack = (act: (writes: PageWrites) => unknown) => assert.throws(() => inTx(act, true), /later step failed/);
  /** Nothing left over by a write: no half-written temporary file, nothing set aside. */
  const tidy = () => {
    const versions = join(root, ".trash/.versions");
    assert.deepEqual(existsSync(versions) ? readdirSync(versions) : [], [], "nothing set aside");
    assert.deepEqual(readdirSync(root, { recursive: true }).filter((name) => String(name).endsWith(".zirma-saving")), [], "no temporary file");
  };
  return { root, world, library, libraryId: id, path, write, text, inTx, rolledBack, tidy };
}

/** `act`, with `during` called in the instant each save swaps a page's new text in: another app's moment. */
function atSwap<T>(during: (page: string) => void, act: () => T): T {
  Library.prototype.beforeSwap = during;
  try { return act(); } finally { delete Library.prototype.beforeSwap; }
}

test("page files are written only inside a world transaction", () => {
  const { world, library } = setup();
  assert.throws(() => pageWrites(world, library), /transaction/);
});

test("the library handed to the rest of the notes only reads pages: it has no way to write one", () => {
  type PageWriting = "save" | "create" | "trash" | "restore" | "move" | "setAside" | "removeUntouched";
  const none: [Extract<keyof Library, PageWriting>] extends [never] ? true : false = true;
  assert.equal(none, true);
  for (const name of ["save", "create", "trash", "restore", "move", "setAside", "removeUntouched"]) assert.equal(name in Library.prototype, false, name);
});

test("save: written over the version read; refused when the page changed since, and the file is not touched", () => {
  const { write, text, library, inTx, tidy } = setup();
  write("Page", "v0\n");
  const base = library.read("Page")!.fp;
  assert.deepEqual(inTx((writes) => writes.save("Page", base, "v1\n")), { written: fingerprint("v1\n") });
  assert.equal(text("Page"), "v1\n");
  write("Page", "v2 from elsewhere\n");
  assert.deepEqual(inTx((writes) => writes.save("Page", fingerprint("v1\n"), "mine\n")), { left: { text: "v2 from elsewhere\n", fp: fingerprint("v2 from elsewhere\n") } });
  assert.equal(text("Page"), "v2 from elsewhere\n");
  assert.deepEqual(inTx((writes) => writes.save("New", fingerprint("x"), "mine\n")), { left: null }, "read as a page that is gone");
  assert.equal(text("New"), null);
  tidy();
});

test("save: one that cannot be written leaves the page as it was and nothing beside it, however often it is tried", () => {
  const { write, text, library, inTx, tidy } = setup();
  write("Page", "v0\n");
  const base = library.read("Page")!.fp;
  const full = () => { throw new Error("ENOSPC: no space left on device"); };
  for (let tries = 0; tries < 3; tries++) assert.throws(() => atSwap(full, () => inTx((writes) => writes.save("Page", base, "mine\n"))), /ENOSPC/);
  assert.equal(text("Page"), "v0\n");
  tidy();
  assert.deepEqual(inTx((writes) => writes.save("Page", base, "mine\n")), { written: fingerprint("mine\n") }, "and is written once it can be");
});

test("save: another app writing in the very instant keeps its version, and the save is not written", () => {
  const { write, text, library, inTx, tidy, path } = setup();
  write("Page", "v0\n");
  const base = library.read("Page")!.fp;
  const theirs = "typed in another app\n";
  const saved = atSwap(() => writeFileSync(path("Page"), theirs), () => inTx((writes) => writes.save("Page", base, "mine\n")));
  assert.deepEqual(saved, { left: { text: theirs, fp: fingerprint(theirs) } });
  assert.equal(text("Page"), theirs);
  // Deleted in the instant: it stays deleted.
  const gone = atSwap(() => unlinkSync(path("Page")), () => inTx((writes) => writes.save("Page", fingerprint(theirs), "mine\n")));
  assert.deepEqual(gone, { left: null });
  assert.equal(text("Page"), null);
  // Made in the instant, while this save makes the page: theirs is the page.
  const made = atSwap(() => writeFileSync(path("Page"), theirs), () => inTx((writes) => writes.save("Page", null, "mine\n")));
  assert.deepEqual(made, { left: { text: theirs, fp: fingerprint(theirs) } });
  assert.equal(text("Page"), theirs);
  tidy();
});

test("save: rolled back after writing, the page is again what it was; a page made is taken away; a page changed again is left", () => {
  const { write, text, library, rolledBack, tidy, path } = setup();
  write("Page", "v0\n");
  rolledBack((writes) => writes.save("Page", library.read("Page")!.fp, "v1\n"));
  assert.equal(text("Page"), "v0\n");
  rolledBack((writes) => writes.save("New", null, "made\n"));
  assert.equal(text("New"), null);
  rolledBack((writes) => { writes.save("Page", library.read("Page")!.fp, "v1\n"); writeFileSync(path("Page"), "v2 typed right after\n"); });
  assert.equal(text("Page"), "v2 typed right after\n", "never written over");
  tidy();
});

test("create: refused when the name is taken, or taken in the very instant; rolled back, it is gone unless changed since", () => {
  const { write, text, rolledBack, inTx, tidy, path, root } = setup();
  write("Page", "theirs\n");
  assert.throws(() => inTx((writes) => writes.create("Page", "mine\n")), /already/);
  mkdirSync(join(root, "Folder"));
  assert.throws(() => inTx((writes) => writes.create("Folder", "mine\n")), /already/, "a folder of pages holds the name too");
  assert.equal(text("Folder"), null);
  assert.throws(() => atSwap(() => writeFileSync(path("New"), "theirs\n"), () => inTx((writes) => writes.create("New", "mine\n"))), /already/);
  assert.equal(text("New"), "theirs\n");
  rolledBack((writes) => writes.create("Again", "mine\n"));
  assert.equal(text("Again"), null);
  rolledBack((writes) => { writes.create("Again", "mine\n"); writeFileSync(path("Again"), "typed right after\n"); });
  assert.equal(text("Again"), "typed right after\n");
  assert.equal(text("Page"), "theirs\n");
  tidy();
});

test("move: only the case of the name changes; rolled back, it is as it was; another page with that name is not written over", () => {
  const { root, write, inTx, rolledBack, library, tidy } = setup();
  const names = () => readdirSync(root, { recursive: true }).map(String).filter((name) => /^kafka/i.test(name)).sort();
  write("kafka", "words\n");
  write("kafka/Topics", "under it\n");
  const before = names();
  rolledBack((writes) => writes.move("kafka", "Kafka"));
  assert.deepEqual(names(), before);
  inTx((writes) => writes.move("kafka", "Kafka"));
  assert.deepEqual(names(), ["Kafka", "Kafka.md", "Kafka/Topics.md"]);
  assert.equal(library.read("Kafka")!.text, "words\n");
  // Only where the disk tells the two names apart can there be another page by this one.
  if (!existsSync(join(root, "kafka.md"))) {
    write("kafka", "another page\n");
    assert.throws(() => inTx((writes) => writes.move("Kafka", "kafka")), { code: "exists" });
    assert.equal(library.read("kafka")!.text, "another page\n");
  }
  tidy();
});

test("trash: refused for a page that is gone; rolled back, put back, unless a page took its name meanwhile", () => {
  const { write, text, rolledBack, inTx, root, path } = setup();
  assert.throws(() => inTx((writes) => writes.trash("Nothing")), /No page/);
  write("Page", "v0\n");
  write("Page/Child", "child\n");
  rolledBack((writes) => writes.trash("Page"));
  assert.equal(text("Page"), "v0\n");
  assert.equal(text("Page/Child"), "child\n");
  let place = "";
  rolledBack((writes) => { place = writes.trash("Page"); writeFileSync(path("Page"), "a new page of that name\n"); });
  assert.equal(text("Page"), "a new page of that name\n");
  assert.equal(readFileSync(join(root, place, "Page.md"), "utf8"), "v0\n", "the trashed one is still in the trash");
});

test("restore: refused when a page took its name; rolled back, it goes into the same place in the trash", () => {
  const { write, text, rolledBack, inTx, root, library } = setup();
  write("Page", "v0\n");
  const place = inTx((writes) => writes.trash("Page"));
  write("Page", "a new page of that name\n");
  assert.throws(() => inTx((writes) => writes.restore("Page", place)), /already/);
  assert.equal(readFileSync(join(root, place, "Page.md"), "utf8"), "v0\n");
  rmSync(join(root, "Page.md"));
  rolledBack((writes) => writes.restore("Page", place));
  assert.equal(text("Page"), null);
  assert.ok(library.inTrash(place), "where the history says it is");
  inTx((writes) => writes.restore("Page", place));
  assert.equal(text("Page"), "v0\n");
});

test("move: refused when the new name is taken; rolled back, moved back with its pages, unless it changed since", () => {
  const { write, text, rolledBack, inTx, path } = setup();
  write("One", "a\n");
  write("One/Child", "child\n");
  write("Two", "b\n");
  assert.throws(() => inTx((writes) => writes.move("One", "Two")), /already/);
  assert.equal(text("One"), "a\n");
  assert.equal(text("Two"), "b\n");
  rolledBack((writes) => writes.move("One", "Three"));
  assert.equal(text("One"), "a\n");
  assert.equal(text("One/Child"), "child\n");
  assert.equal(text("Three"), null);
  rolledBack((writes) => { writes.move("One", "Three"); writeFileSync(path("Three"), "a, changed right after\n"); });
  assert.equal(text("Three"), "a, changed right after\n", "kept where it was changed");
  assert.equal(text("Three/Child"), "child\n");
});

test("set aside and remove: rolled back, the page is back as it was", () => {
  const { write, text, rolledBack, tidy } = setup();
  write("Page", "v0\n");
  rolledBack((writes) => writes.setAside("Page"));
  assert.equal(text("Page"), "v0\n");
  rolledBack((writes) => writes.remove("Page"));
  assert.equal(text("Page"), "v0\n");
  tidy();
});

test("a step rolled back after it made, trashed or put back a page leaves the file, the history and the index together", () => {
  const { world, library, write, text } = setup();
  write("Page", "v0 words\n");
  indexLibrary(world, library);
  const ids = () => listPages(world).map((page) => page.id).sort();
  const failing = (act: () => void) => assert.throws(() => world.tx(() => { act(); throw new Error("later step failed"); }), /later step failed/);

  failing(() => createPage(world, library, { parent: null, title: "New" }));
  assert.equal(text("New"), null);
  assert.deepEqual(ids(), ["Page"]);
  assert.deepEqual(listHistory(world, "New"), []);

  failing(() => trashPage(world, library, "Page"));
  assert.equal(text("Page"), "v0 words\n");
  assert.deepEqual(ids(), ["Page"]);
  assert.deepEqual(searchPages(world, "words").map((hit) => hit.id), ["Page"]);
  assert.deepEqual(listHistory(world, "Page"), []);

  trashPage(world, library, "Page");
  const [deleted] = listHistory(world, "Page");
  failing(() => flipHistory(world, library, deleted.id));
  assert.equal(text("Page"), null);
  assert.deepEqual(ids(), []);
  assert.equal(listHistory(world, "Page")[0].undone, false);
  assert.deepEqual(flipHistory(world, library, deleted.id), { ok: true }, "the trash still holds it where the history says");
  assert.equal(text("Page"), "v0 words\n");
});
