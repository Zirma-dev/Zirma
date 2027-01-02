/** Jots (docs/design/notes-jots.md): a page a day, made when something is written, one page for a day however many
 * devices write in it; the page they are under is found wherever it goes; and the weekly pass about the user does not
 * read them. Every library is a temporary folder of made-up pages. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, listEvents, openWorld, type World } from "@zirma/core";
import { invokeOp, jobProfiles, type ModuleServices, runQuery, runTools } from "@zirma/module-kit";
import { createNotesModule, indexLibrary, type JotDays, listHistory, type NotesSnapshot, setCompile } from "../src/index.ts";
import { compileDue } from "../src/compile.ts";
import { dayOf, dayPage, isDay } from "../src/day.ts";

type Written = { id: string; made: boolean; text: string; fp: string };

function setup(t: TestContext) {
  const temporary = () => { const dir = mkdtempSync(join(tmpdir(), "zirma-jots-test-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
  const root = temporary();
  const module = createNotesModule({ defaultRoot: root });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  t.after(() => world.close());
  const library = () => module.library(world);
  library();
  const file = (path: string, text: string, folder = root) => { mkdirSync(join(folder, path, ".."), { recursive: true }); writeFileSync(join(folder, path), text); };
  const sync = () => module.sync!.run(world, {} as ModuleServices, new AbortController().signal);
  const index = () => { indexLibrary(world, library().library); };
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, [module], { op: name, requestId: `r${++n}`, input }).result as Record<string, unknown>;
  const send = async (body: object) => {
    const answer = await module.routes!.find((one) => one.path === "/api/notes/day")!.handle({
      world, body, query: new URLSearchParams(), changed: () => {}, log: () => {}, web: { on: false }, startJob: () => "",
    } as never) as { json: Written };
    return answer.json;
  };
  const write = (date: string, text: string) => send({ library: library().id, date, text });
  const days = (input: object = {}) => runQuery([module], world, "note.days", input) as JotDays;
  const jots = () => (module.snapshot!(world) as NotesSnapshot).jots;
  const text = (id: string) => library().library.read(id)?.text ?? null;
  return { root, temporary, module, world, library, file, index, op, send, write, days, jots, text, sync };
}

const words = (text: string | null) => text?.replace(/^---\ncreated: \d{4}-\d{2}-\d{2}\n---\n/, "");

test("a day has a page from its first words on, and nothing is made before", async (t) => {
  const { root, world, write, send, days, jots, text, library } = setup(t);
  assert.deepEqual(days(), { page: null, days: [], more: false });
  assert.deepEqual(jots(), { page: null, under: "Jots", home: true }, "where the first one will go is known before it is there");
  for (const [body, code, reason] of [
    [{ date: "2026-12-30", text: " \n\n " }, "invalid", "empty"], [{ date: "2026-02-30", text: "Rain" }, "invalid", "date"], [{ date: "Rain", text: "Rain" }, "invalid", "date"],
    [{ library: "elsewhere", date: "2026-12-30", text: "Rain" }, "state", "library"],
  ] as const) await assert.rejects(send({ library: library().id, ...body }), { name: "Refused", code, detail: { reason } });
  assert.ok(!existsSync(join(root, "Jots")), "refused, or only looked at: no folder, no page");

  const made = await write("2026-12-30", "\nSplit the mint.\n\n- three pots\n");
  assert.deepEqual([made.id, made.made], ["Jots/2026-12-30", true]);
  assert.equal(words(text(made.id)), "Split the mint.\n\n- three pots\n");
  assert.equal(made.text, text(made.id));
  assert.equal(made.fp, library().library.read(made.id)!.fp, "the editor goes on from this version");
  assert.deepEqual(jots(), { page: "Jots", under: "Jots", home: true });
  assert.deepEqual(listHistory(world, made.id).map((entry) => [entry.kind, entry.actor]), [["create", "user"]]);
});

test("a day written from two devices is one page with both their words", async (t) => {
  const { root, write, text, file, index } = setup(t);
  await write("2026-12-30", "- [ ] Water the mint");
  const second = await write("2026-12-30", "Rain all day.");
  assert.equal(second.made, false);
  assert.equal(words(second.text), "- [ ] Water the mint\n\nRain all day.\n");
  assert.deepEqual(readdirSync(join(root, "Jots")), ["2026-12-30.md"]);
  // The answer was lost and the device sends its words again, gone on with since: they are not there twice.
  await write("2026-12-29", "Finished");
  await write("2026-12-29", "Finished");
  assert.equal(words((await write("2026-12-29", "Finished the lighthouse book.")).text), "Finished the lighthouse book.\n");
  // So they are when another device had written above them.
  await write("2026-12-25", "Dinner for six.");
  const above = await write("2026-12-25", "Lost at riddles.");
  assert.equal((await write("2026-12-25", "Lost at riddles.")).text, above.text);
  // A day's file made elsewhere keeps its properties and its line ends; one with only pages under it gets its own page.
  file("Jots/2026-12-28.md", "---\r\nicon: cup\r\n---\r\nFrom the Mac.\r\n");
  file("Jots/2026-12-27/Recipe.md", "Dumplings.\n");
  file("Jots/2026-12-26.md", "");
  index();
  await write("2026-12-28", "From\nthe phone.");
  assert.equal(text("Jots/2026-12-28"), "---\r\nicon: cup\r\n---\r\nFrom the Mac.\r\n\r\nFrom\r\nthe phone.\r\n");
  assert.equal((await write("2026-12-27", "Cooked.")).id, "Jots/2026-12-27");
  assert.equal(text("Jots/2026-12-27"), "Cooked.\n");
  await write("2026-12-26", "Ran.");
  assert.equal(text("Jots/2026-12-26"), "Ran.\n");
  assert.ok(!existsSync(join(root, "Jots", "2026-12-27 2.md")));
});

test("what is written in a day stays out of the event log; the devices are told which page", async (t) => {
  const { world, write } = setup(t);
  await write("2026-12-30", "Nobody else reads this.");
  await write("2026-12-30", "Nor this.");
  const events = listEvents(world, { after: 0 }).events;
  assert.ok(events.some((event) => event.kind === "note.saved" && event.subject === "note:Jots/2026-12-30"));
  assert.doesNotMatch(JSON.stringify(events), /Nobody else|Nor this/);
});

test("the contents: the days there are, the newest first, with their first words", async (t) => {
  const { write, days, file, index } = setup(t);
  await write("2026-12-30", `# Pour-over log\n\n15 g, 92 degrees.\n\n${"More. ".repeat(60)}`);
  await write("2025-01-02", "Dumplings.");
  await write("2026-02-28", "Ran five kilometres.");
  file("Jots/2026-02-29.md", "No such day.\n");
  file("Jots/Ideas.md", "Not a day.\n");
  file("Jots/2026-03-01.md", "![[Window.png]]\n");
  file("Jots/2026-03-02/Recipe.md", "A page under a day with no words.\n");
  index();
  const all = days();
  assert.deepEqual([all.page, all.more], ["Jots", false]);
  assert.deepEqual(all.days.map((day) => day.date), ["2026-12-30", "2026-03-01", "2026-02-28", "2025-01-02"]);
  assert.match(all.days[0].words, /^Pour-over log\n15 g, 92 degrees\.\nMore\. /);
  assert.equal(all.days[0].words.length, 200);
  assert.deepEqual([all.days[1].words, all.days[1].materials], ["", ["image"]], "a picture's file name is not something written");
  assert.deepEqual(all.days[2], { date: "2026-02-28", id: "Jots/2026-02-28", words: "Ran five kilometres." });
  file("Jots/2026-03-01.md", "![[Window.png]]\n\nThe new one. ![[Quote.pdf#page=2]]\n\n![[Recipe]]\n");
  index();
  assert.equal(days().days[1].words, "The new one. \nRecipe", "the words beside them, and a page shown in it by its name");
  // A long list comes in parts, each before the last day of the one above it.
  const first = days({ limit: 2 });
  assert.deepEqual([first.days.length, first.more], [2, true]);
  const rest = days({ limit: 4, before: first.days[1].date });
  assert.deepEqual([rest.days.map((day) => day.date), rest.more], [["2026-02-28", "2025-01-02"], false]);
});

test("the jots' page is found wherever it goes, and another page can be it", async (t) => {
  const { root, write, days, jots, op, file, index, sync } = setup(t);
  await write("2026-12-29", "Rain.");
  file("Life.md", "Mine.\n");
  index();
  op("note.move", { id: "Jots", title: "Small notes" });
  assert.equal(jots()!.page, "Small notes");
  op("note.move", { id: "Small notes", parent: "Life" });
  op("note.move", { id: "Life", title: "Home" });
  assert.equal((await write("2026-12-30", "Mint.")).id, "Home/Small notes/2026-12-30");
  // Moved in the folder by hand, and seen there as the pages it was.
  renameSync(join(root, "Home", "Small notes"), join(root, "Days"));
  await sync();
  index();
  assert.equal(jots()!.page, "Days");
  assert.equal(days().days.length, 2);
  // One day alone put elsewhere by hand does not take the others' place with it.
  mkdirSync(join(root, "Kept"));
  renameSync(join(root, "Days", "2026-12-29.md"), join(root, "Kept", "2026-12-29.md"));
  await sync();
  index();
  assert.deepEqual([jots()!.page, days().days.map((day) => day.date)], ["Days", ["2026-12-30"]]);

  // Only the case of its name changed by hand: the disk may find it by the old one as well.
  renameSync(join(root, "Days"), join(root, "between"));
  renameSync(join(root, "between"), join(root, "days"));
  index();
  assert.deepEqual([jots()!.page, days().days.map((day) => day.id)], ["days", ["days/2026-12-30"]]);

  // Days the user already keeps under a page of their own.
  file("Log/2024-05-01.md", "An old day.\n");
  index();
  op("note.jots", { page: "Log" });
  assert.deepEqual(days().days.map((day) => day.id), ["Log/2024-05-01"]);
  assert.equal((await write("2026-12-30", "Mint.")).id, "Log/2026-12-30");
  assert.throws(() => op("note.jots", { page: "Nowhere" }), { name: "Refused", code: "missing" });
  assert.throws(() => op("note.jots", { page: "zirma_notes/About you" }), { name: "Refused", code: "no_permission" });
  op("note.jots", { home: false });
  assert.deepEqual(jots(), { page: "Log", under: "Log", home: false });
  op("note.jots", { page: null });
  assert.deepEqual(jots(), { page: null, under: "Jots", home: false }, "none chosen, and none by the jots' own name");
});

test("a page known as the jots' by its name alone is still theirs under another", async (t) => {
  for (const by of ["Zirma", "hand"]) {
    const { root, days, jots, op, file, index, sync } = setup(t);
    // Days another Zirma put in this folder: nothing was written here yet, so nothing is kept of it.
    file("Jots/2026-12-29.md", "Rain.\n");
    file("Jots/2026-12-28.md", "Finished the lighthouse book.\n");
    index();
    assert.equal(jots()!.page, "Jots");
    if (by === "Zirma") op("note.move", { id: "Jots", title: "Days" });
    else { renameSync(join(root, "Jots"), join(root, "Days")); await sync(); index(); }
    assert.equal(jots()!.page, "Days", `renamed by ${by}`);
    assert.equal(days().days.length, 2);
  }
});

test("deleted, the jots' page is made again at the next words; put back, it is it again", async (t) => {
  const { write, jots, op, text, world } = setup(t);
  await write("2026-12-29", "Rain.");
  op("note.delete", { id: "Jots" });
  assert.equal(jots()!.page, null);
  const entry = world.db.prepare("SELECT id FROM note_history WHERE page = 'Jots' AND kind = 'delete'").get()!.id;
  op("note.undo", { entry });
  assert.equal(jots()!.page, "Jots");
  op("note.delete", { id: "Jots" });
  assert.equal((await write("2026-12-30", "Mint.")).id, "Jots/2026-12-30");
  assert.equal(text("Jots/2026-12-29"), null);
});

test("each folder of notes has its own jots, there again when the folder is", async (t) => {
  const { root, temporary, write, jots, days, op, file, index } = setup(t);
  await write("2026-12-29", "Rain.");
  op("note.move", { id: "Jots", title: "Mine" });
  const other = temporary();
  file("Mine/Plan.md", "Another page by that name.\n", other);
  file("jots/2026-01-01.md", "Written by another Zirma.\n", other);
  op("note.library", { root: other });
  index();
  assert.equal(jots()!.page, "jots", "days under the jots' own name are jots");
  assert.equal((await write("2026-12-30", "Mint.")).id, "jots/2026-12-30");
  op("note.move", { id: "Mine", title: "Yours" });
  op("note.library", { root });
  index();
  assert.equal(jots()!.page, "Mine", "a page moved in the other folder is not this one's");
  assert.deepEqual(days().days.map((day) => day.id), ["Mine/2026-12-29"]);
});

test("the weekly pass about the user does not read the jots; a chat the user asks in does", async (t) => {
  const { world, module, write, file, index, library, sync } = setup(t);
  await write("2026-12-30", "Worried about the lighthouse. ![[Scan.txt]]");
  setCompile(world, { enabled: true, time: "08:00" });
  const due = () => compileDue(world, { now: Date.now(), locale: "en" });
  assert.equal(due(), null, "nothing but jots: nothing to read");
  file("Plan.md", "The lighthouse trip. ![[Tickets.txt]]\n");
  file("Attachments/Scan.txt", "lighthouse letter\n");
  file("Attachments/Tickets.txt", "lighthouse tickets\n");
  index();
  await sync();
  const files = world.db.prepare("SELECT path FROM note_files WHERE library = ? ORDER BY path").all(library().id).map((row) => row.path);
  assert.deepEqual(files, ["Attachments/Scan.txt", "Attachments/Tickets.txt"], "both files are read");

  type Tool = { name: string; execute(params: unknown, signal: AbortSignal): unknown };
  const use = (tools: readonly Tool[], name: string, params: object) => String(tools.find((tool) => tool.name === name)!.execute(params, new AbortController().signal));
  const pass = jobProfiles(world, [module])["note-compile"].tools as unknown as Tool[], chat = runTools(world, [module]) as unknown as Tool[];
  assert.match(use(pass, "note_list", {}), /Plan/);
  assert.doesNotMatch(use(pass, "note_list", {}), /Jots/);
  const found = use(pass, "note_search", { query: "lighthouse" });
  assert.match(found, /\[\[Plan\]\][\s\S]*Tickets\.txt/);
  assert.doesNotMatch(found, /Jots|Worried|Scan/);
  for (const page of ["Jots/2026-12-30", "2026-12-30", "[[2026-12-30]]", "Attachments/Scan.txt", "Scan.txt"]) assert.doesNotMatch(use(pass, "note_read", { page }), /Worried|letter/, page);
  assert.match(use(pass, "note_read", { page: "Tickets.txt" }), /lighthouse tickets/);
  // A day put in by hand and not read into the index yet, by any spelling of its path the disk takes.
  file("Jots/2026-12-31.md", "Worried again.\n");
  for (const page of ["Jots/2026-12-31", "jots/2026-12-31"]) assert.doesNotMatch(use(pass, "note_read", { page }), /Worried/, page);

  assert.match(use(chat, "note_search", { query: "lighthouse" }), /Jots\/2026-12-30[\s\S]*Scan\.txt/);
  assert.match(use(chat, "note_read", { page: "Jots/2026-12-30" }), /Worried about the lighthouse/);
  assert.match(due()!.goal, /note_list/, "a pass is due for the page that is not a jot");
});

test("a day is one the calendar has", () => {
  for (const day of ["2026-12-30", "2024-02-29", "0999-01-01"]) assert.ok(isDay(day), day);
  for (const day of ["2026-02-29", "2026-13-01", "2026-00-10", "2026-1-2", "2026-12-30 ", "20261230", ""]) assert.ok(!isDay(day), day);
});

test("a page is a day's by its place and its name", () => {
  assert.equal(dayOf("Jots", dayPage("Jots", "2026-12-30")), "2026-12-30");
  assert.equal(dayOf("Life/Jots", "Life/Jots/2026-12-30"), "2026-12-30");
  for (const id of ["Jots", "Jots/Recipes", "Jots/2026-02-30", "Jots/2026-12-30/Photos", "2026-12-30", "Jots 2/2026-12-30"]) assert.equal(dayOf("Jots", id), null, id);
  assert.equal(dayOf(null, "Jots/2026-12-30"), null, "no page for the jots yet");
});
