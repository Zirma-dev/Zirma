/** What goes from the notes once an account is disconnected (module-kit `forget`, docs/design/google-mcp.md §9): of what
 * Zirma wrote after reading it, the pages the user does not keep as it left them. Each change is taken back the way the
 * user would (history.ts), newest first, so what they wrote themselves stays; then what the history, the trash and the
 * log still say of it goes too, and there is no taking it back again. What the user said about themselves in a chat and
 * Zirma noted (layer.ts `rememberSaid`) is asked about line by line, as theirs: it stays unless they say that it goes. */
import { existsSync } from "node:fs";
import { ASSISTANT_ACTOR, eventsAbout, forgetEvents, latestEventSeq, recordDomainEvent, Refused, thingGone, type CoreEvent, type Work, type World, type Written } from "@zirma/module-kit";
import { movePage } from "./domain.ts";
import { flipHistory, forgetWords } from "./history.ts";
import { readKept } from "./kept-format.ts";
import { removeReject } from "./layer-store.ts";
import { type Library, LibraryError, titleOf } from "./library.ts";
import { lineOfPage } from "./told.ts";
import { emptyTrash } from "./writes.ts";

/** `said`: the user said it, and Zirma noted it. */
interface Entry { id: string; page: string; kind: "edit" | "create"; order: number; whole: boolean; said: boolean }

/** The words Zirma asked to remember in this work, still unanswered. */
const asked = (world: World, work: Work): Array<{ id: string; words: string }> => world.db.prepare("SELECT id, replace FROM note_suggestions WHERE state = 'open' AND replace IS NOT NULL AND id IN (SELECT value FROM json_each(?))")
  .all(JSON.stringify(suggestions(work))).map((row) => ({ id: row.id as string, words: row.replace as string }));
const suggestions = ({ events }: Work) => events.flatMap(({ kind, payload }) => (kind === "note.suggested" && typeof payload.id === "string" ? [payload.id] : []));

/** What was written in this work and not taken back since, newest first: by its runs, and by the user's yes to what they
 * proposed or asked, and the lines the user said. */
function written(world: World, work: Work): Entry[] {
  return world.db.prepare(`SELECT id, page, kind, rowid AS at, before IS NOT NULL OR after IS NOT NULL AS whole, json_extract(extra, '$.said') IS NOT NULL AS said FROM note_history WHERE undone = 0 AND kind IN ('edit', 'create')
    AND (actor = ? AND run_id IN (SELECT value FROM json_each(?)) OR json_extract(extra, '$.suggestion') IN (SELECT value FROM json_each(?))
      OR json_extract(extra, '$.proposal') IN (SELECT value FROM json_each(?4)) OR EXISTS (SELECT 1 FROM json_each(extra, '$.proposals') WHERE value IN (SELECT value FROM json_each(?4)))) ORDER BY rowid DESC`)
    .all(ASSISTANT_ACTOR, JSON.stringify(work.runs), JSON.stringify(suggestions(work)), JSON.stringify(work.marks))
    .map((row) => ({ id: row.id as string, page: row.page as string, kind: row.kind as Entry["kind"], order: row.at as number, whole: row.whole === 1, said: row.said === 1 }));
}
/** Of those, the lines the user said that are still on their page. */
function noted(world: World, library: Library, work: Work): Array<{ ref: string; words: string; entry: Entry }> {
  const facts = new Map(work.events.flatMap(({ kind, payload }) => (kind === "note.remembered" ? [[payload.entry as string, payload.fact as string] as const] : [])));
  return written(world, work).flatMap((entry) => {
    const words = entry.said ? facts.get(entry.id) : undefined, text = words === undefined ? null : library.read(entry.page)?.text;
    if (words === undefined || !text) return [];
    const ref = lineOfPage(entry.page, words);
    return readKept(text).lines.some((line) => lineOfPage(entry.page, line.text) === ref) ? [{ ref, words, entry }] : [];
  });
}

/** The names this work gave that are still the pages', the newest first on each page: until one it did not give. */
function names(world: World, { events }: Work): Array<{ page: string; from: string; to: string }> {
  const given = new Set(events.flatMap(({ kind, payload: { from, to } }) => (kind === "note.renamed" ? [JSON.stringify([from, to])] : [])));
  if (!given.size) return [];
  const now = new Map<string, string | null>();
  return world.db.prepare("SELECT page, json_extract(extra, '$.from') AS was, json_extract(extra, '$.to') AS became FROM note_history WHERE kind = 'rename' AND undone = 0 ORDER BY rowid DESC").all().flatMap((row) => {
    const page = row.page as string, from = row.was as string, to = row.became as string, name = now.has(page) ? now.get(page) : titleOf(page);
    // Only put elsewhere, under the same name.
    if (titleOf(from) === titleOf(to)) return [];
    const ours = name === titleOf(to) && given.has(JSON.stringify([from, to]));
    now.set(page, ours ? titleOf(from) : null);
    return ours ? [{ page, from, to }] : [];
  });
}

const refOf = (what: string) => `note:${what}`;
export function wroteNotes(world: World, library: Library, work: Work): Written[] {
  const renamed = names(world, work), there = (page: string) => library.read(page) !== null || existsSync(library.folder(page));
  const pages = [...new Set([...written(world, work).filter((entry) => !entry.said).map((entry) => entry.page).filter((page) => library.read(page)), ...renamed.map(({ page }) => page).filter(there)])];
  return [...pages.map((page) => {
    // Once the name is taken back the page goes by the one it had.
    const also = renamed.filter((one) => one.page === page).map(({ from }) => refOf(`${page.slice(0, page.length - titleOf(page).length)}${titleOf(from)}`));
    return { ref: refOf(page), title: titleOf(page), ...(also.length ? { also } : {}) };
  }), ...asked(world, work).map(({ id, words }) => ({ ref: refOf(id), title: words })), ...noted(world, library, work).map(({ ref, words, entry }) => ({ ref, title: words, said: true as const, also: [refOf(entry.page)] }))];
}

/** The user wrote on the page since it was made, or has pages under it: then it does not go whole. */
function theirs(world: World, { page, order }: Entry): boolean {
  return !!world.db.prepare("SELECT 1 FROM note_pages WHERE substr(id, 1, length(?1) + 1) = ?1 || '/'").get(page) || !!world.db.prepare(`SELECT 1 FROM note_history WHERE page = ? AND rowid > ? AND kind = 'edit' AND actor = 'user' AND undone = 0
    AND json_extract(extra, '$.proposal') IS NULL AND json_extract(extra, '$.proposals') IS NULL AND json_extract(extra, '$.suggestion') IS NULL`).get(page, order);
}

/** One page back to what it was without Zirma's changes: each that still comes out by itself. */
function takePage(world: World, library: Library, page: string, entries: readonly Entry[]): void {
  for (const entry of entries) {
    if (entry.kind === "create" && theirs(world, entry) || entry.kind === "edit" && !entry.whole) continue;
    // The user has written in the same words since: they stay.
    try { flipHistory(world, library, entry.id); } catch (error) { if (!(error instanceof Refused)) throw error; }
  }
  const kept = world.db.prepare("SELECT extra FROM note_history WHERE id = ?");
  const extras = entries.map((entry) => JSON.parse((kept.get(entry.id)?.extra as string | null) ?? "{}") as { rejects?: number[]; place?: string });
  world.tx((db) => {
    for (const reject of extras.flatMap(({ rejects }) => rejects ?? [])) removeReject(world, reject);
    if (!library.read(page)) db.prepare("DELETE FROM note_history WHERE page = ?").run(page);
    else {
      // The page's whole text is kept with each change: every one since the first of these has its words.
      db.prepare("UPDATE note_history SET before = NULL, after = NULL WHERE page = ? AND rowid >= ?").run(page, Math.min(...entries.map((entry) => entry.order)));
      db.prepare("UPDATE note_history SET extra = NULL, summary = '' WHERE undone = 1 AND id IN (SELECT value FROM json_each(?))").run(JSON.stringify(entries.map((entry) => entry.id)));
    }
  });
  for (const { place } of extras) if (place) { emptyTrash(library, place); thingGone(world, refOf(place)); }
}

/** A page's name back to what it was, in the links to it too, and nothing of the other in the history. Answers where the
 * page is now: where it was, when another has that name by now. */
function takeName(world: World, library: Library, page: string, { from, to }: { from: string; to: string }): string {
  let now: string;
  try { now = movePage(world, library, { id: page, title: titleOf(from) }).id; } catch (error) {
    if (!(error instanceof Refused || error instanceof LibraryError)) throw error;
    return page;
  }
  const given = JSON.stringify([page, to]), says = "kind IN ('links', 'rename') AND (json_extract(extra, '$.from') IN (SELECT value FROM json_each(?1)) OR json_extract(extra, '$.to') IN (SELECT value FROM json_each(?1)))";
  for (const row of world.db.prepare(`SELECT DISTINCT page FROM note_history WHERE ${says}`).all(given)) forgetWords(world, row.page as string, [titleOf(to)]);
  world.db.prepare(`DELETE FROM note_history WHERE ${says}`).run(given);
  return now;
}

/** The names of this work that are not kept, taken back. Answers where those pages are now. A
 * device that has one of those pages open finds it no more by that path: what led from it says the name. */
function takeNames(world: World, library: Library, work: Work, refs: ReadonlySet<string>): string[] {
  const at = new Map<string, string>(), had: string[] = [], since = latestEventSeq(world);
  for (const one of names(world, work)) {
    const page = at.get(one.page) ?? one.page;
    if (!refs.has(refOf(one.page)) || titleOf(page) !== titleOf(one.to)) continue;
    const now = takeName(world, library, page, one);
    if (now === page) continue;
    at.set(one.page, now);
    had.push(page, one.to);
  }
  if (!had.length) return [];
  const named = new Set(had), says = ({ payload: { from, to } }: CoreEvent) => named.has(from as string) || named.has(to as string);
  forgetEvents(world, {
    subjects: had.filter((page) => !library.read(page)).map(refOf), under: had.map(refOf),
    seqs: [...work.events, ...eventsAbout(world, { after: since, prefixes: [refOf("")], limit: 500 })].filter(says).map((event) => event.seq),
  });
  return [...at.values()];
}

export function takeNotes(world: World, library: Library, work: Work, taken: ReadonlySet<string>): void {
  const named = takeNames(world, library, work, taken), refs = new Set([...taken, ...named.map(refOf)]);
  const lines = new Set(noted(world, library, work).flatMap(({ ref, entry }) => (taken.has(ref) ? [entry.id] : [])));
  const entries = written(world, work).filter((entry) => (entry.said ? lines.has(entry.id) : refs.has(refOf(entry.page))));
  const pages = new Set(entries.map((entry) => entry.page));
  for (const page of pages) if (library.read(page)) takePage(world, library, page, entries.filter((entry) => entry.page === page));
  const unasked = asked(world, work).filter(({ id }) => refs.has(refOf(id))).map(({ id }) => id);
  if (!pages.size && !unasked.length && !named.length) return;
  world.tx((db) => {
    db.prepare("DELETE FROM note_suggestions WHERE id IN (SELECT value FROM json_each(?))").run(JSON.stringify(unasked));
    // Of a page that is gone, all; of one that stays, this work. Its moves are told to devices that still have its old
    // name (history.ts `pathSince`).
    forgetEvents(world, { subjects: [...pages].filter((page) => !library.read(page)).map(refOf), seqs: work.events.filter(({ kind, payload }) => kind.startsWith("note.") && kind !== "note.renamed" && (kind === "note.remembered" ? lines.has(payload.entry as string) : pages.has(payload.page as string) || unasked.includes(payload.id as string))).map((event) => event.seq) });
    recordDomainEvent(world, { kind: "note.forgotten_read", subject: "note", payload: { count: new Set([...pages, ...named]).size + unasked.length } });
  });
}
