/** The notes say no one way (docs/design/refusals.md R3): an op or query that cannot be done throws `Refused` with a
 * shared reason, and nothing of it is kept, not the command and not an event. A yes that only finds its suggestion
 * no longer fits is done (the suggestion is put away), not refused. Made-up pages in a temporary folder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, listEvents, openWorld, type World } from "@zirma/core";
import { invokeOp, runQuery } from "@zirma/module-kit";
import { createNotesModule, indexLibrary, listHistory, savePage } from "../src/index.ts";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "zirma-notes-refusals-test-"));
  const module = createNotesModule({ defaultRoot: root });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  const { library, id } = module.library(world);
  const write = (path: string, text: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, `${path}.md`), text); indexLibrary(world, library); };
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  /** How an op was refused: its name, reason and what it carries. */
  const refused = (name: string, input: unknown) => {
    try { op(name, input); } catch (error) {
      const { name: kind, code, detail } = error as { name: string; code?: string; detail?: unknown };
      return { name: kind, code, ...(detail ? { detail } : {}) };
    }
    return assert.fail(`${name} was not refused`);
  };
  const commands = () => world.db.prepare("SELECT COUNT(*) AS n FROM core_commands").get()!.n;
  return { module, world, library, libraryId: id, write, op, refused, commands };
}

test("every refusal of the notes is a shared reason, thrown, and leaves no command and no event behind", () => {
  const { module, world, library, libraryId, write, refused, commands } = setup();
  write("V60", "Water 92 degrees\n");
  savePage(world, library, libraryId, { library: libraryId, id: "V60", base: library.read("V60")!.fp, text: "Water 94 degrees\n" });
  const [edit] = listHistory(world, "V60");
  write("V60", "All rewritten\n");
  const before = { commands: commands(), events: listEvents(world).events.length };

  // Taken back after its lines changed again: it says so (refusals.md 1.3 #1), with the page's reason.
  assert.deepEqual(refused("note.undo", { entry: edit.id }), { name: "Refused", code: "changed" });
  assert.deepEqual(refused("note.undo", { entry: "no-such-change" }), { name: "Refused", code: "missing" });
  // A page given back that is not Zirma's: the reason reaches the page (1.3 #2), not only "did not work".
  assert.deepEqual(refused("note.return", { id: "V60" }), { name: "Refused", code: "invalid" });
  assert.deepEqual(refused("note.adopt", { id: "V60" }), { name: "Refused", code: "invalid" });
  assert.deepEqual(refused("note.suggestion", { id: "gone", accept: true }), { name: "Refused", code: "missing" });
  assert.deepEqual(refused("note.discard", { id: "V60" }), { name: "Refused", code: "changed" });
  assert.deepEqual(refused("note.move", { id: "Nowhere", title: "x" }), { name: "Refused", code: "missing" });
  assert.deepEqual(refused("note.append", { id: "Nowhere", text: "a line" }), { name: "Refused", code: "missing" });
  assert.deepEqual(refused("note.batch_go", { id: "none" }), { name: "Refused", code: "state" });
  assert.deepEqual(refused("note.tidy_undo", { id: "none" }), { name: "Refused", code: "missing" });
  assert.deepEqual(refused("note.sort", { device: "mac-1", level: "Nowhere", order: "name" }), { name: "Refused", code: "missing" });
  assert.throws(() => runQuery([module], world, "note.file", { name: "nothing.pdf" }), { name: "Refused", code: "missing" });
  assert.throws(() => runQuery([module], world, "note.held", { id: "none" }), { name: "Refused", code: "missing" });

  assert.equal(commands(), before.commands, "no refusal is kept as a command done");
  assert.equal(listEvents(world).events.length, before.events, "nor told as an event");
  assert.equal(library.read("V60")!.text, "All rewritten\n", "and the page is as it was");
});

test("an answer put into a page with no words, or into no page, is refused by its reason", () => {
  const { refused, write } = setup();
  write("Kafka", "My first line\n");
  assert.deepEqual(refused("note.put", { id: "Kafka", text: "   ", from: { conversation: "c1" } }), { name: "Refused", code: "invalid" });
  assert.deepEqual(refused("note.put", { id: "Nowhere", text: "one line", from: { conversation: "c1" } }), { name: "Refused", code: "missing" });
});

test("a yes to a suggestion that no longer fits is done: the suggestion is put away, and the page says it was stale", () => {
  const { world, write, op } = setup();
  write("V60", "Water 92 degrees, bloom 30 seconds.\n");
  // A suggestion as the tidying left them before they were proposals (layer.ts `decideSuggestion` still answers them).
  world.db.prepare("INSERT INTO note_suggestions (id, page, kind, find, replace, reason, key, state, at) VALUES ('s1', 'V60', 'edit', 'Water 92 degrees', 'Water 94 degrees', 'r', 'k', 'open', '2026-12-01T00:00:00Z')").run();
  const id = "s1";
  write("V60", "All rewritten\n");
  assert.deepEqual(op("note.suggestion", { id, accept: true }), { ok: true, id: "V60", entry: null, stale: true });
  assert.equal(world.db.prepare("SELECT state FROM note_suggestions WHERE id = ?").get(id)!.state, "stale", "kept put away: it is not offered again");
});

test("the notes' addresses refuse the same way, with the notes' own reason beside the shared one (refusals R4)", async () => {
  const { module, world, library, libraryId, write } = setup();
  write("V60", "Water 92 degrees\n");
  write("Link", "https://example.com/brew\n");
  const routes = module.routes!;
  let told = 0;
  const call = async (path: string, body: unknown, web = false) => routes.find((one) => one.path === path)!.handle({
    world, body, query: new URLSearchParams(), changed: () => { told += 1; }, log: () => {}, web: { on: web }, startJob: () => "run",
  } as never);
  const refusedAt = async (path: string, body: unknown, web = false) => {
    try { await call(path, body, web); } catch (error) {
      const { name, code, detail } = error as { name: string; code?: string; detail?: unknown };
      return { name, code, detail };
    }
    return assert.fail(`${path} was not refused`);
  };
  const now = library.read("V60")!;

  // A save over a page changed since: the page as it is now goes with the refusal, for the editor to bring in.
  assert.deepEqual(await refusedAt("/api/notes/save", { library: libraryId, id: "V60", base: "f-old", text: "Water 94 degrees\n" }),
    { name: "Refused", code: "changed", detail: { reason: "changed", current: { text: now.text, fp: now.fp } } });
  assert.deepEqual(await refusedAt("/api/notes/save", { library: "elsewhere", id: "V60", base: now.fp, text: "x\n" }),
    { name: "Refused", code: "state", detail: { reason: "library" } });
  assert.deepEqual(await refusedAt("/api/notes/save", { library: libraryId, id: "zirma_notes/x", base: null, text: "x\n" }),
    { name: "Refused", code: "no_permission", detail: { reason: "zirma" } });
  assert.equal(library.read("V60")!.text, "Water 92 degrees\n", "nothing written");
  assert.equal(told, 0);

  // The same shared reason, told apart by the notes' own: the web is off, or the address cannot be read.
  assert.deepEqual(await refusedAt("/api/notes/tidy", { library: libraryId, id: "Link", fp: library.read("Link")!.fp }),
    { name: "Refused", code: "state", detail: { reason: "web_off" } });
  assert.deepEqual(await refusedAt("/api/notes/web", { url: "https://example.com/brew" }),
    { name: "Refused", code: "state", detail: { reason: "web_off" } });
  assert.deepEqual(await refusedAt("/api/notes/web", { url: "ftp://example.com/brew" }, true),
    { name: "Refused", code: "invalid", detail: { reason: "unreadable" } });

  // Done is still an answer.
  const saved = await call("/api/notes/save", { library: libraryId, id: "V60", base: now.fp, text: "Water 94 degrees\n" }) as { status: number; json: { ok: boolean } };
  assert.equal(saved.status, 200);
  assert.equal(saved.json.ok, true);
  assert.equal(told, 1);
});

test("a save is for the page that had the name when it was read, wherever that is now, not for one given the name since", async () => {
  const { module, world, library, libraryId, op } = setup();
  const read = (id: string) => runQuery([module], world, "note.page", { id }) as { id: string; fp: string; seen: number; created: number };
  const save = (body: object) => module.routes!.find((one) => one.path === "/api/notes/save")!.handle({
    world, body: { library: libraryId, ...body }, query: new URLSearchParams(), changed: () => {}, log: () => {}, web: { on: false }, startJob: () => "run",
  } as never);
  const same = { body: "The same words.\n" };
  op("note.create", { title: "Plan", ...same });
  op("note.create", { title: "Look", parent: "Plan", ...same });
  const opened = read("Plan"), under = read("Plan/Look");

  // Renamed twice, and both names given to new pages that say the very same.
  op("note.move", { id: "Plan", title: "Trip" });
  op("note.create", { title: "Plan", ...same });
  op("note.create", { title: "Look", parent: "Plan", ...same });
  op("note.move", { id: "Trip", title: "Kyoto" });
  const now = read("Plan");
  assert.equal(now.fp, opened.fp);
  await save({ id: "Plan", seen: opened.seen, base: opened.fp, text: "Mine.\n" });
  await save({ id: "Plan/Look", seen: under.seen, base: under.fp, text: "Mine too.\n" });
  assert.deepEqual(["Kyoto", "Kyoto/Look"].map((id) => library.read(id)?.text), ["Mine.\n", "Mine too.\n"]);
  assert.deepEqual(["Plan", "Plan/Look"].map((id) => library.read(id)?.fp), [opened.fp, under.fp], "the new pages are as they were");

  // Read after the renames, the name is the new page's; so it is for a device that does not say when it read it.
  await save({ id: "Plan", seen: now.seen, base: now.fp, text: "In the new one.\n" });
  await save({ id: "Plan/Look", base: under.fp, text: "Here too.\n" });
  assert.deepEqual(["Plan", "Plan/Look"].map((id) => library.read(id)?.text), ["In the new one.\n", "Here too.\n"]);
  assert.equal(library.read("Kyoto")!.text, "Mine.\n");
});
