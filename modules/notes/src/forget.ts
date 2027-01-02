/** What goes from the notes once an account is disconnected (module-kit `forget`, docs/design/google-mcp.md §9): of what
 * Zirma wrote after reading it, the pages the user does not keep as it left them. Each change is taken back the way the
 * user would (history.ts), newest first, so what they wrote themselves stays; then what the history, the trash and the
 * log still say of it goes too, and there is no taking it back again. What the user said about themselves in a chat is
 * their own words (layer.ts `rememberSaid`), and is left alone. */
import { ASSISTANT_ACTOR, forgetEvents, recordDomainEvent, Refused, type Work, type World, type Wrote } from "@zirma/module-kit";
import { flipHistory } from "./history.ts";
import { removeReject } from "./layer-store.ts";
import { type Library, titleOf } from "./library.ts";
import { emptyTrash } from "./writes.ts";

interface Entry { id: string; page: string; kind: "edit" | "create"; order: number; whole: boolean }

/** The words Zirma asked to remember in this work, still unanswered. */
const asked = (world: World, work: Work): Array<{ id: string; words: string }> => world.db.prepare("SELECT id, replace FROM note_suggestions WHERE state = 'open' AND replace IS NOT NULL AND id IN (SELECT value FROM json_each(?))")
  .all(JSON.stringify(suggestions(work))).map((row) => ({ id: row.id as string, words: row.replace as string }));
const suggestions = ({ events }: Work) => events.flatMap(({ kind, payload }) => (kind === "note.suggested" && typeof payload.id === "string" ? [payload.id] : []));

/** What was written in this work and not taken back since, newest first: by its runs, and by the user's yes to what they
 * proposed or asked. */
function written(world: World, work: Work): Entry[] {
  const steps = work.proposals.flatMap((proposal) => proposal.steps.flatMap(({ input }) => (input && typeof input === "object" && "mark" in input ? [input.mark] : [])));
  return world.db.prepare(`SELECT id, page, kind, rowid AS at, before IS NOT NULL OR after IS NOT NULL AS whole FROM note_history WHERE undone = 0 AND kind IN ('edit', 'create') AND json_extract(extra, '$.said') IS NULL
    AND (actor = ? AND run_id IN (SELECT value FROM json_each(?)) OR json_extract(extra, '$.suggestion') IN (SELECT value FROM json_each(?))
      OR json_extract(extra, '$.proposal') IN (SELECT value FROM json_each(?4)) OR EXISTS (SELECT 1 FROM json_each(extra, '$.proposals') WHERE value IN (SELECT value FROM json_each(?4)))) ORDER BY rowid DESC`)
    .all(ASSISTANT_ACTOR, JSON.stringify(work.runs), JSON.stringify(suggestions(work)), JSON.stringify(steps))
    .map((row) => ({ id: row.id as string, page: row.page as string, kind: row.kind as Entry["kind"], order: row.at as number, whole: row.whole === 1 }));
}

const refOf = (what: string) => `note:${what}`;
export function wroteNotes(world: World, library: Library, work: Work): Wrote[] {
  const pages = [...new Set(written(world, work).map((entry) => entry.page))].filter((page) => library.read(page));
  return [...pages.map((page) => ({ ref: refOf(page), title: titleOf(page) })), ...asked(world, work).map(({ id, words }) => ({ ref: refOf(id), title: words }))];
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
  for (const { place } of extras) if (place) emptyTrash(library, place);
}

export function takeNotes(world: World, library: Library, work: Work, refs: ReadonlySet<string>): void {
  const entries = written(world, work).filter((entry) => refs.has(refOf(entry.page)));
  const pages = new Set(entries.map((entry) => entry.page));
  for (const page of pages) if (library.read(page)) takePage(world, library, page, entries.filter((entry) => entry.page === page));
  const unasked = asked(world, work).filter(({ id }) => refs.has(refOf(id))).map(({ id }) => id);
  if (!pages.size && !unasked.length) return;
  world.tx((db) => {
    db.prepare("DELETE FROM note_suggestions WHERE id IN (SELECT value FROM json_each(?))").run(JSON.stringify(unasked));
    // Of a page that is gone, all; of one that stays, this work. Its moves are told to devices that still have its old
    // name (history.ts `pathSince`).
    forgetEvents(world, { subjects: [...pages].filter((page) => !library.read(page)).map(refOf), seqs: work.events.filter(({ kind, payload }) => kind.startsWith("note.") && kind !== "note.renamed" && (pages.has(payload.page as string) || unasked.includes(payload.id as string))).map((event) => event.seq) });
    recordDomainEvent(world, { kind: "note.forgotten_read", subject: "note", payload: { count: pages.size + unasked.length } });
  });
}
