/** The upgrade that clears what Zirma's notes pass made before it kept only the page about the user
 * (notes-two-layers.md 4.5, 2026-12-10): its pages on subjects go to the trash once, the page about the user stays, its
 * suggestions on the user's pages close, and a page the user takes back is not cleared again.
 * Every library is a temporary folder of made-up pages; the world is a file, opened once before the upgrade and once after. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, listOpenProposals, openWorld, type Locale, type World } from "@zirma/core";
import { aboutId, createNotesModule, indexLibrary, openSuggestions, ZIRMA_DIR } from "../src/index.ts";
import { flipHistory } from "../src/history.ts";
import { keepPage, suggestEdit, suggestMove, suggestRemember } from "../src/layer.ts";

const UPGRADE = "note:20";

/** A world as an older Zirma left it: two pages on subjects, the page about the user, and suggestions waiting. */
function before(locale: Locale = "en") {
  const root = mkdtempSync(join(tmpdir(), "zirma-clear-test-"));
  const path = join(mkdtempSync(join(tmpdir(), "zirma-clear-world-")), "world.db");
  const old = createNotesModule({ defaultRoot: root });
  const world = openWorld(path, [...CORE_MIGRATIONS, ...old.migrations.filter((one) => one.id !== UPGRADE)]);
  world.db.prepare("INSERT INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library } = old.library(world);
  const write = (id: string, text: string) => { mkdirSync(join(root, id, ".."), { recursive: true }); writeFileSync(join(root, `${id}.md`), text); };
  write("Pour-over/V60 settings", "Ratio 1:15, water 92 degrees.\n");
  write("To try this weekend", "- try the water at 94 degrees\n");
  write("Pour-over", "Coffee at home at the weekend.\n");
  indexLibrary(world, library);
  const line = { text: "Usually the V60, ratio 1:15", sources: ["V60 settings"] };
  assert.ok(keepPage(world, library, { title: "Coffee", sections: [{ lines: [line] }], why: "x" }, "en").ok);
  assert.ok(keepPage(world, library, { title: "Weekend", sections: [{ lines: [{ text: "Wants to try 94 degrees", sources: ["To try this weekend"] }] }], why: "x" }, "en").ok);
  assert.match(suggestEdit(world, library, { page: "Pour-over/V60 settings", find: "water 92 degrees", replace: "water 92–94 degrees", reason: "r", sources: ["To try this weekend"] }), /Suggested/);
  assert.match(suggestMove(world, { page: "To try this weekend", under: "Pour-over", reason: "r" }), /Suggested/);
  assert.match(suggestRemember(world, library, { fact: "Likes pour-over", from: "a letter" }, locale), /Asked/);
  // One from before the changes became proposals (notes-suggestions.md S2), still in the notes' own table.
  world.db.prepare("INSERT INTO note_suggestions (id, page, kind, find, replace, reason, key, state, at) VALUES ('old', 'Pour-over', 'edit', 'weekend', 'every weekend', 'r', 'k', 'open', '2026-12-01T00:00:00Z')").run();
  assert.equal(listOpenProposals(world).length, 2);
  assert.deepEqual(openSuggestions(world, library).map((one) => one.kind).sort(), ["edit", "remember"]);
  world.close();
  return { root, path };
}

/** The same world opened by this Zirma: the upgrade runs, and the folder is opened as the app opens it. */
function after(root: string, path: string): { world: World; library: ReturnType<ReturnType<typeof createNotesModule>["library"]>["library"] } {
  const module = createNotesModule({ defaultRoot: root });
  const world = openWorld(path, [...CORE_MIGRATIONS, ...module.migrations]);
  return { world, library: module.library(world).library };
}

// In both languages: the page about the user is known by its name, which each has its own.
for (const locale of ["en", "zh"] as const) test(`after the upgrade (${locale}), Zirma's pages on subjects are in the trash, the page about the user is not, and its edits and moves no longer wait`, () => {
  const { root, path } = before(locale);
  assert.ok(existsSync(join(root, ZIRMA_DIR, "Coffee.md")));
  const { world, library } = after(root, path);

  assert.ok(!existsSync(join(root, ZIRMA_DIR, "Coffee.md")));
  assert.ok(!existsSync(join(root, ZIRMA_DIR, "Weekend.md")));
  assert.ok(existsSync(join(root, `${aboutId(locale)}.md`)), "the page about the user stays");
  assert.ok(existsSync(join(root, "Pour-over.md")), "the user's pages stay");
  const deleted = world.db.prepare("SELECT page FROM note_history WHERE kind = 'delete' ORDER BY page").all().map((row) => row.page);
  assert.deepEqual(deleted, [`${ZIRMA_DIR}/Coffee`, `${ZIRMA_DIR}/Weekend`], "each as a step the user can take back");
  assert.deepEqual(listOpenProposals(world), [], "the edit and the move no longer wait");
  assert.deepEqual(world.db.prepare("SELECT DISTINCT state FROM core_proposals").all().map((row) => row.state), ["expired"], "taken back, not a no from the user");
  assert.deepEqual(openSuggestions(world, library).map((one) => one.kind), ["remember"], "a fact to remember still waits for a yes");
  assert.equal(world.db.prepare("SELECT count(*) AS n FROM note_pending").get()!.n, 0, "done once");
  world.close();
});

test("a page taken back from the trash is not cleared again on the next start", () => {
  const { root, path } = before();
  const first = after(root, path);
  const step = first.world.db.prepare("SELECT id FROM note_history WHERE kind = 'delete' AND page = ?").get(`${ZIRMA_DIR}/Coffee`)!.id as string;
  flipHistory(first.world, first.library, step, false);
  assert.ok(existsSync(join(root, ZIRMA_DIR, "Coffee.md")));
  first.world.close();

  const again = after(root, path);
  assert.ok(existsSync(join(root, ZIRMA_DIR, "Coffee.md")));
  again.world.close();
});

test("a new world has nothing to clear and does not try again", () => {
  const root = mkdtempSync(join(tmpdir(), "zirma-clear-test-"));
  const module = createNotesModule({ defaultRoot: root });
  const world = openWorld(":memory:", [...CORE_MIGRATIONS, ...module.migrations]);
  module.library(world);
  assert.equal(world.db.prepare("SELECT count(*) AS n FROM note_pending").get()!.n, 0);
  world.close();
});
