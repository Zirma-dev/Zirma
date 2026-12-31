/** Jots (docs/design/notes-jots.md): a page a day, made when something is first written that day and never before. The
 * days are ordinary pages named by their date (`2026-12-30`) under one ordinary page, the jots' page. Which page that is
 * is kept here for each folder of notes, so it can be renamed, moved, or be a page the user already keeps days under. */
import { existsSync } from "node:fs";
import { type Migration, recordDomainEvent, Refused, type World } from "@zirma/module-kit";
import { createPage, savePage } from "./domain.ts";
import { inZirma, type Library } from "./library.ts";
import { parsePage } from "./markdown/index.ts";
import { pagesUsing } from "./material.ts";
import { getPage } from "./page-index.ts";
import type { JotDays, Material } from "./types.ts";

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

/** The page Zirma keeps the days under when the user has not chosen one. */
export const JOTS = "Jots";
/** A day's name, as SQLite matches it. A name that only looks like a date is told apart by `isDay`. */
const DAY_NAME = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]";
/** How much of a day's words its line in the contents gets: more than two lines hold on the widest page. */
const LINE_CHARS = 200;

/** The row of the folder that is open. */
const HERE = "root = (SELECT root FROM note_library WHERE one = 1)";

/** A day there is, written `2026-12-30`. */
export function isDay(date: string): boolean {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return !!at && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date);
}

/** Whether a page is the jots' page or under it. */
export const inJots = (jots: string | null, page: string): boolean => jots !== null && (page === jots || page.startsWith(`${jots}/`));

const keptPage = (world: World) => (world.db.prepare(`SELECT page FROM note_jots WHERE ${HERE}`).get()?.page as string | null | undefined) ?? null;

/** The page the days are under, or null while there is none: the one kept for this folder while it is there, else a
 * page by the jots' own name that has days under it (the folder was used by another Zirma, or put back). */
export function jotsPage(world: World): string | null {
  const kept = keptPage(world);
  if (kept && getPage(world, kept)) return kept;
  const found = world.db.prepare(`SELECT p.id FROM note_pages p WHERE p.parent IS NULL AND p.zirma = 0 AND lower(p.id) = lower(?)
    AND EXISTS (SELECT 1 FROM note_pages d WHERE d.parent = p.id AND d.title GLOB '${DAY_NAME}')`).get(JOTS);
  return (found?.id as string | undefined) ?? null;
}

/** Which page the days are under, and whether today's jot is on the notes' first page, for the snapshot. */
export function jotsState(world: World): { page: string | null; home: boolean } {
  const row = world.db.prepare(`SELECT home FROM note_jots WHERE ${HERE}`).get();
  return { page: jotsPage(world), home: row?.home !== 0 };
}

/** Another page for the days (null: the one Zirma makes), or today's jot on or off the first page. The pages stay as
 * they are: only where days are looked for and written changes. */
export function setJots(world: World, input: { page?: string | null; home?: boolean }): { ok: true } {
  const { page, home } = input;
  if (page && inZirma(page)) throw new Refused("no_permission", "Zirma's pages are Zirma's");
  if (page && !getPage(world, page)) throw new Refused("missing", "No such page");
  world.tx((db) => {
    db.prepare("INSERT INTO note_jots (root) SELECT root FROM note_library WHERE one = 1 ON CONFLICT (root) DO NOTHING").run();
    if (page !== undefined) db.prepare(`UPDATE note_jots SET page = ? WHERE ${HERE}`).run(page);
    if (home !== undefined) db.prepare(`UPDATE note_jots SET home = ? WHERE ${HERE}`).run(home ? 1 : 0);
    recordDomainEvent(world, { kind: "note.jots_set", subject: "note:library", payload: { ...input } });
  });
  return { ok: true };
}

/** The files in the notes that are not the jots' alone: for a reader that is not shown the jots (the weekly pass,
 * tools.ts), neither is what is only put in one of them. */
export function filesOutsideJots(world: World, libraryId: string, jots: string): Set<string> {
  const files = world.db.prepare("SELECT path FROM note_files WHERE library = ?").all(libraryId).map((row) => row.path as string);
  return new Set(files.filter((path) => {
    if (inJots(jots, path)) return false;
    const pages = pagesUsing(world, path);
    return !pages.length || pages.some((page) => !inJots(jots, page));
  }));
}

/** A day written in: the page as it is now, and whether this made it. */
export type DayAnswer =
  | { ok: true; id: string; made: boolean; text: string; fp: string }
  | { ok: false; reason: "library" | "date" | "empty" | "changed" };

/** Puts the first words written on a device for a day that had no page when they were begun. The day's page is made
 * with them. When it is there by now (another device made it, or this one's answer was lost on the way), they go at
 * its end: nothing is written over, and there is never a second page for the day. */
export function writeDay(world: World, library: Library, libraryId: string, input: { library: string; date: string; text: string }): DayAnswer {
  if (input.library !== libraryId) return { ok: false, reason: "library" };
  if (!isDay(input.date)) return { ok: false, reason: "date" };
  const words = input.text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  if (!words) return { ok: false, reason: "empty" };
  return world.tx(() => {
    const under = jotsPage(world) ?? ownPage(world);
    const id = `${under}/${input.date}`;
    const before = library.read(id);
    // A day with pages under it and no words of its own is a folder: its page is written where it stands.
    if (!before && !existsSync(library.folder(id))) createPage(world, library, { parent: under, title: input.date, body: `${words}\n` });
    else {
      const saved = savePage(world, library, libraryId, { library: libraryId, id, base: before?.fp ?? null, text: withWords(before?.text ?? "", words) });
      if (!saved.ok) return { ok: false, reason: "changed" };
    }
    // Kept from the first words on, also when it was found by its name: renamed after this, it is still the one.
    if (keptPage(world) !== under) setJots(world, { page: under });
    const now = library.read(id)!;
    return { ok: true, id, made: !before, text: now.text, fp: now.fp };
  });
}

/** The page Zirma keeps the days under, by the name it has in the folder already if there is one. */
function ownPage(world: World): string {
  return (world.db.prepare("SELECT id FROM note_pages WHERE parent IS NULL AND zirma = 0 AND lower(id) = lower(?)").get(JOTS)?.id as string | undefined) ?? JOTS;
}

/** The page with `words` after what it says. When the words begin with all it says they are the same words gone on
 * with (the answer to the first save was lost, and the device sent them again): they take its place. */
function withWords(text: string, words: string): string {
  const { body, front, eol, bom } = parsePage(text);
  const head = front ? body.slice(0, front.end) : "";
  const said = body.slice(head.length).trimEnd();
  const plain = said.replace(/\r\n?/g, "\n").replace(/^\n+/, "");
  const rest = words.startsWith(plain) ? words : `${plain}\n\n${words}`;
  const line = head && !/\n$/.test(head) ? eol : "";
  return `${bom ? "\uFEFF" : ""}${head}${line}${`${rest}\n`.replace(/\n/g, eol)}`;
}

/** The days there are, the newest first, each with its first words: the jots' contents. `before`: only days before
 * that one, for the next part of a long list; `more` says there are others after these. */
export function jotDays(world: World, input: { before?: string; limit: number }): JotDays {
  const page = jotsPage(world);
  if (!page) return { page, days: [], more: false };
  const rows = world.db.prepare(`SELECT p.id, p.title, p.materials, substr(t.body, 1, ${LINE_CHARS}) AS words FROM note_pages p LEFT JOIN note_text t ON t.rowid = p.text_rowid
    WHERE p.parent = ? AND p.file = 1 AND p.title GLOB '${DAY_NAME}' AND p.title < ? ORDER BY p.title DESC LIMIT ?`).all(page, input.before ?? "9999-99-99", input.limit + 1);
  const days = rows.slice(0, input.limit).filter((row) => isDay(row.title as string)).map((row) => ({
    date: row.title as string, id: row.id as string, words: (row.words as string | null) ?? "",
    ...(row.materials ? { materials: (row.materials as string).split(",") as Material[] } : {}),
  }));
  return { page, days, more: rows.length > input.limit };
}
