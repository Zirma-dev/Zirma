/** What goes from the notes with a disconnected account (src/forget.ts): what Zirma wrote after reading it, unless the
 * user keeps it, and never a word of theirs. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { acceptProposal, claimNextRun, CORE_MIGRATIONS, listEvents, listOpenProposals, noteAccountRead, openWorld, submitRun, withCoreContext, workAfterReading, type World } from "@zirma/core";
import { applyStep, runTools, type ModuleServices } from "@zirma/module-kit";
import { createNotesModule, listHistory } from "../src/index.ts";
import { createPage, savePage, trashPage } from "../src/domain.ts";
import { suggestEdit, suggestRemember } from "../src/layer.ts";
import { putIntoPage } from "../src/put.ts";

const ME = "me@example.com", TRIP = "# Trip\n\nMy own line.\n\n## Plan\n\n- pack\n";
async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "zirma-forget-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const module = createNotesModule({ defaultRoot: root });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  t.after(() => world.close());
  const { library, id } = module.library(world);
  writeFileSync(join(root, "Trip.md"), TRIP);
  await module.sync!.run(world, {} as ModuleServices, new AbortController().signal);
  // One turn, running, that has read the account.
  const run = submitRun(world, { requestId: "ask", goal: "x", profile: "assistant", context: { view: "note.list", open: { id: "Trip" } } }).run;
  assert.equal(claimNextRun(world, "test")?.id, run.id);
  const as = <T>(act: () => T) => withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, act);
  as(() => noteAccountRead(world, ME, true));
  const put = (params: Record<string, unknown>) => as(async () => String(await runTools(world, [module]).find((one) => one.name === "note_put")!.execute(params, new AbortController().signal)));
  const text = (page: string) => library.read(page)?.text ?? null;
  /** The user saves the page with this in place of that. */
  const write = (page: string, from: string, to: string) => {
    const read = library.read(page)!;
    assert.ok(read.text.includes(from));
    return savePage(world, library, id, { library: id, id: page, base: read.fp, text: read.text.replace(from, to) });
  };
  const { wrote, take } = module.forget!;
  return {
    world, library, from: { conversation: run.conversationId, run: run.id }, as, put, text, write,
    wrote: () => wrote!(world, workAfterReading(world, ME)),
    take: (...refs: string[]) => take!(world, workAfterReading(world, ME), new Set(refs)),
    /** All that is kept of the notes, on disk and in the database, that still says it. */
    secrets: (word = /SECRET/) => [
      ...(readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name)).filter((path) => word.test(path + readFileSync(path, "utf8")))),
      ...world.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'note_%' OR name = 'core_events')").all().map((row) => row.name as string)
        .filter((table) => world.db.prepare(`SELECT * FROM "${table}"`).all().some((row) => word.test(JSON.stringify(row)))),
    ],
  };
}

test("what it put into a page comes out again, the user's words as they are, and nothing says what it was", async (t) => {
  const { world, put, text, write, wrote, take, secrets } = await setup(t);
  await put({ text: "- SECRET at ten", under: "Plan" });
  write("Trip", "My own line.", "My own line, longer.");
  await put({ text: "SECRET is in room 4." });
  assert.match(text("Trip")!, /longer\..*SECRET at ten.*room 4/s);
  assert.deepEqual(wrote(), [{ ref: "note:Trip", title: "Trip" }]);
  take("note:Trip");
  assert.equal(text("Trip"), TRIP.replace("My own line.", "My own line, longer."));
  assert.deepEqual([wrote(), secrets()], [[], []]);
  assert.ok(listHistory(world, "Trip").length, "that it was changed is still told");
  take("note:Trip");
  assert.equal(text("Trip"), TRIP.replace("My own line.", "My own line, longer."), "again changes nothing");
});

test("a page it made goes for good, unless the user has written in it: then only what is still Zirma's goes", async (t) => {
  const { world, library, from, as, text, write, wrote, take, secrets } = await setup(t);
  const make = (title: string) => as(() => createPage(world, library, { title, body: `${title}: SECRET.\n`, actor: "alfred" })).id;
  const gone = make("Lunch"), theirs = make("Dinner");
  // As the button under an answer puts it, which says what the answer was of.
  putIntoPage(world, library, { page: theirs, text: "SECRET wine.", how: "append", from });
  write(theirs, "SECRET wine.", "SECRET wine.\n\nI will bring bread.");
  assert.deepEqual(wrote().map((one) => one.ref).sort(), ["note:Dinner", "note:Lunch"]);
  take("note:Lunch", "note:Dinner");
  assert.deepEqual([text(gone), library.list().map((page) => page.id).sort()], [null, ["Dinner", "Trip"]]);
  assert.match(text(theirs)!, /I will bring bread\./);
  assert.doesNotMatch(text(theirs)!, /wine/, "what it added later came out");
  assert.deepEqual(wrote().map((one) => one.title), ["Dinner"], "still there, so still listed");
  assert.deepEqual(secrets().map((where) => where.split("/").at(-1)), ["Dinner.md", "note_pages", "note_text", "note_text_content"], "only the page that stays, and the search's words of it");
  assert.deepEqual(secrets(/Lunch/), []);
});

test("a change it proposed and the user took, and a fact it asked to remember, are its words too", async (t) => {
  const { world, library, as, text, wrote, take, secrets } = await setup(t);
  const module = createNotesModule({ defaultRoot: library.root });
  as(() => suggestEdit(world, library, { page: "Trip", find: "My own line.", replace: "My own line. SECRET at ten.", reason: "SECRET", sources: [] }));
  const [proposal] = listOpenProposals(world);
  acceptProposal(world, proposal.id, (step) => applyStep(world, [module], step));
  assert.match(text("Trip")!, /SECRET at ten/);
  as(() => suggestRemember(world, library, { fact: "SECRET every Tuesday", from: "the calendar" } as never, "en"));
  assert.deepEqual(wrote().map((one) => one.title), ["Trip", "SECRET every Tuesday"]);
  take(...wrote().map((one) => one.ref));
  assert.deepEqual([text("Trip"), wrote()], [TRIP, []]);
  assert.deepEqual(secrets().filter((where) => where !== "core_events"), []);
  assert.deepEqual(listEvents(world, { limit: 500 }).events.filter((event) => event.kind.startsWith("note.") && /SECRET/.test(JSON.stringify(event.payload))), []);
});

test("a page deleted since is not listed, and keeping everything changes nothing", async (t) => {
  const { world, library, as, put, text, wrote, take } = await setup(t);
  await put({ text: "- SECRET at ten" });
  const made = as(() => createPage(world, library, { title: "Lunch", actor: "alfred" })).id;
  trashPage(world, library, made);
  assert.deepEqual(wrote().map((one) => one.title), ["Trip"]);
  const before = text("Trip");
  take();
  assert.equal(text("Trip"), before);
});
