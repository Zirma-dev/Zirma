/** Jots (docs/design/notes-jots.md): a page a day, made when something is first written that day and never before. The
 * days are ordinary pages named by their date (`2026-12-30`) under one ordinary page, the jots' page. Which page that is
 * is kept for each folder of notes (jots-page.ts), so it can be renamed, moved, or be a page the user already keeps days
 * under. */
import { existsSync } from "node:fs";
import { recordDomainEvent, Refused, type World } from "@zirma/module-kit";
import { dayPage, isDay, JOTS } from "./day.ts";
import { createPage, savePage } from "./domain.ts";
import { DAY_NAME, inJots, jotsPage, keepJots, onFirstPage } from "./jots-page.ts";
import { inZirma, type Library } from "./library.ts";
import { linkPage, parsePage } from "./markdown/index.ts";
import { pagesUsing } from "./material.ts";
import { getPage, materialOf } from "./page-index.ts";
import type { JotDays, Material } from "./types.ts";

/** How much of a day's words its line in the contents gets: more than two lines hold on the widest page. */
const LINE_CHARS = 200;

/** Which page the days are under, where a day written now goes, and whether today's jot is on the notes' first page, for
 * the snapshot. */
export function jotsState(world: World): { page: string | null; under: string; home: boolean } {
  const page = jotsPage(world);
  return { page, under: page ?? ownPage(world), home: onFirstPage(world) };
}

/** Another page for the days (null: the one Zirma makes), or today's jot on or off the first page. The pages stay as
 * they are: only where days are looked for and written changes. */
export function setJots(world: World, input: { page?: string | null; home?: boolean }): { ok: true } {
  const { page } = input;
  if (page && inZirma(page)) throw new Refused("no_permission", "Zirma's pages are Zirma's");
  if (page && !getPage(world, page)) throw new Refused("missing", "No such page");
  world.tx(() => {
    keepJots(world, input);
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
    const id = dayPage(under, input.date);
    const before = library.read(id);
    // A day with pages under it and no words of its own is a folder: its page is written where it stands.
    if (!before && !existsSync(library.folder(id))) createPage(world, library, { parent: under, title: input.date, body: `${words}\n` });
    else {
      const saved = savePage(world, library, libraryId, { library: libraryId, id, base: before?.fp ?? null, text: withWords(before?.text ?? "", words) });
      if (!saved.ok) return { ok: false, reason: "changed" };
    }
    // Kept from the first words on, whatever its name becomes.
    keepJots(world, { page: under });
    const now = library.read(id)!;
    return { ok: true, id, made: !before, text: now.text, fp: now.fp };
  });
}

/** The page Zirma keeps the days under, by the name it has in the folder already if there is one. */
function ownPage(world: World): string {
  return (world.db.prepare("SELECT id FROM note_pages WHERE parent IS NULL AND zirma = 0 AND lower(id) = lower(?)").get(JOTS)?.id as string | undefined) ?? JOTS;
}

/** The page with `words` after what it says. The answer to a first save can be lost on the way, and the device then sends
 * the words again: when they begin with all the page says they are the same words gone on with, and take its place; when
 * the page ends with them (another device had written above them) they are there already. */
function withWords(text: string, words: string): string {
  const { body, front, eol, bom } = parsePage(text);
  const head = front ? body.slice(0, front.end) : "";
  const said = body.slice(head.length).trimEnd();
  const plain = said.replace(/\r\n?/g, "\n").replace(/^\n+/, "");
  if (plain.endsWith(`\n\n${words}`)) return text;
  const rest = words.startsWith(plain) ? words : `${plain}\n\n${words}`;
  const line = head && !/\n$/.test(head) ? eol : "";
  return `${bom ? "\uFEFF" : ""}${head}${line}${`${rest}\n`.replace(/\n/g, eol)}`;
}

/** A day's first words without the names of the pictures and files put in it: the index keeps those for the search. */
function wordsOf(world: World, page: string, body: string): string {
  const files = world.db.prepare("SELECT target FROM note_links WHERE page = ? AND embed = 1").all(page).map((row) => row.target as string).filter((target) => materialOf(linkPage(target)));
  // The longest first: one name may be the end of another.
  return files.sort((a, b) => b.length - a.length).reduce((words, name) => words.replaceAll(name, ""), body).replace(/^\s*\n/gm, "").trim();
}

/** The days there are, the newest first, each with its first words: the jots' contents. `before`: only days before
 * that one, for the next part of a long list; `more` says there are others after these. */
export function jotDays(world: World, input: { before?: string; limit: number }): JotDays {
  const page = jotsPage(world);
  if (!page) return { page, days: [], more: false };
  const rows = world.db.prepare(`SELECT p.id, p.title, p.materials, substr(t.body, 1, ${LINE_CHARS * 5}) AS words FROM note_pages p LEFT JOIN note_text t ON t.rowid = p.text_rowid
    WHERE p.parent = ? AND p.file = 1 AND p.title GLOB '${DAY_NAME}' AND p.title < ? ORDER BY p.title DESC LIMIT ?`).all(page, input.before ?? "9999-99-99", input.limit + 1);
  const days = rows.slice(0, input.limit).filter((row) => isDay(row.title as string)).map((row) => {
    const id = row.id as string, body = (row.words as string | null) ?? "";
    return {
      date: row.title as string, id, words: (row.materials ? wordsOf(world, id, body) : body).slice(0, LINE_CHARS),
      ...(row.materials ? { materials: (row.materials as string).split(",") as Material[] } : {}),
    };
  });
  return { page, days, more: rows.length > input.limit };
}
