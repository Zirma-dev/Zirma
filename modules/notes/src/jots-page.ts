/** Which page the jots' days are under (docs/design/notes-jots.md §4), for each folder of notes. What is done with the days
 * is in jots.ts; this is by itself for follow.ts, which takes it along when the page is renamed or moved. */
import type { Migration, World } from "@zirma/module-kit";
import { JOTS } from "./day.ts";

/** By the folder and not by the library's id, which is another at every switch of folder: back in a folder, its jots
 * are where they were. `page` null: none chosen and none made yet. `home`: today's jot is on the notes' first page. */
export const JOTS_MIGRATIONS: Migration[] = [{
  id: "note:27",
  sql: `
CREATE TABLE note_jots (
  root TEXT PRIMARY KEY NOT NULL,
  page TEXT,
  home INTEGER NOT NULL DEFAULT 1 CHECK (home IN (0, 1))
) STRICT;
`,
}];

/** A day's name, as SQLite matches it. A name that only looks like a date is told apart by `isDay`. */
export const DAY_NAME = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]";

/** The row of the folder that is open. */
const HERE = "root = (SELECT root FROM note_library WHERE one = 1)";

/** Whether today's jot is on the notes' first page: until it is switched off. */
export const onFirstPage = (world: World): boolean => world.db.prepare(`SELECT home FROM note_jots WHERE ${HERE}`).get()?.home !== 0;

/** Whether a page is the jots' page or under it. */
export const inJots = (jots: string | null, page: string): boolean => jots !== null && (page === jots || page.startsWith(`${jots}/`));

/** The one kept for the open folder, there or not. */
export const keptPage = (world: World): string | null => (world.db.prepare(`SELECT page FROM note_jots WHERE ${HERE}`).get()?.page as string | null | undefined) ?? null;

/** The page the days are under, or null while there is none: the one kept for this folder while it is there, else a
 * page by the jots' own name that has days under it (the folder was used by another Zirma, or put back). */
export function jotsPage(world: World): string | null {
  const kept = keptPage(world);
  if (kept && world.db.prepare("SELECT 1 FROM note_pages WHERE id = ?").get(kept)) return kept;
  const found = world.db.prepare(`SELECT p.id FROM note_pages p WHERE p.parent IS NULL AND p.zirma = 0 AND lower(p.id) = lower(?)
    AND EXISTS (SELECT 1 FROM note_pages d WHERE d.parent = p.id AND d.title GLOB '${DAY_NAME}')`).get(JOTS);
  return (found?.id as string | undefined) ?? null;
}

/** Which page it is from now on for the open folder (null: none chosen), whatever its name becomes; and whether today's
 * jot is on the notes' first page. */
export function keepJots(world: World, { page, home }: { page?: string | null; home?: boolean }): void {
  world.db.prepare("INSERT INTO note_jots (root) SELECT root FROM note_library WHERE one = 1 ON CONFLICT (root) DO NOTHING").run();
  if (page !== undefined) world.db.prepare(`UPDATE note_jots SET page = ? WHERE ${HERE}`).run(page);
  if (home !== undefined) world.db.prepare(`UPDATE note_jots SET home = ? WHERE ${HERE}`).run(home ? 1 : 0);
}
