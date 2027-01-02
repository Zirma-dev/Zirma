/** Which of the user's things say something of an account that was read for an AI (docs/design/google-mcp.md §3): a to-do,
 * a page, a link or an event that Zirma wrote or changed in a guarded conversation (account-reads.ts), or that came of
 * the user's yes to what it proposed there. Their words are kept to the same AI services as the conversation's own.
 *
 * It is written down as the change is recorded (events.ts), by the thing's ref (`todo:<id>`, refs.ts), so a module has
 * nothing to do for it; what it must do is ask before it tells a model of a thing (`mayTell`). A part of a thing that is
 * told by itself (a page's name, a line of it) is named after it: `<ref>#<part>`. A row goes once the user was shown
 * the thing and keeps it, which makes it theirs, or the thing is gone (account-clear.ts, `dropThings`).
 *
 * A thing may show words that are another's: a goal's page names the links put on it, a page links to one whose name Zirma
 * gave. That is kept as where the words are from, not as an account, so it is so for as long as it is so of those. */
import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync } from "node:sqlite";

/** The condition that a conversation (`id`, an SQL expression) is guarded. Here, where nothing else of the core is
 * imported, for the queries that are put together as their files are read. */
export const GUARDED = (id: string) => `EXISTS (SELECT 1 FROM core_account_reads ar WHERE ar.conversation_id = ${id} AND ar.guarded = 1)`;

/** What the core records about itself, which is none of the user's things. */
const NOT_THINGS = new Set(["run", "conversation", "proposal", "outbound", "notice", "job", "file", "tool", "device", "project", "connector", "skill", "model", "google", "mail"]);

/** Whose words a thing has: a run's, those of the run that proposed them, or those of a conversation up to now. */
export interface WrittenBy { run?: string | null; proposal?: string; conversation?: string }
/** A thing was written: what accounts the conversation its words come from has read, guarded, it now says something of. */
export function markWritten(db: DatabaseSync, ref: string, by: WrittenBy): void {
  if (NOT_THINGS.has(ref.slice(0, ref.indexOf(":")))) return;
  const run = by.run ?? db.prepare("SELECT run_id FROM core_proposals WHERE id = ?").get(by.proposal ?? "")?.run_id
    ?? db.prepare("SELECT id FROM core_runs WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1").get(by.conversation ?? "")?.id;
  if (!run) return;
  db.prepare(`INSERT INTO core_account_things (ref, account, run_id)
    SELECT ?1, ar.account, r.id FROM core_runs r JOIN core_account_reads ar ON ar.conversation_id = r.conversation_id AND ar.guarded = 1 WHERE r.id = ?2
    ON CONFLICT (ref, account) DO UPDATE SET run_id = excluded.run_id`).run(ref, run as string);
}

/** The part of a thing that is its name; the one that is what it has of other things, the links on a goal's page; and the
 * names it has in its words, of the things they link to. */
const NAME = "#name", OTHERS = "#others", NAMED = "#named";
export const nameRef = (ref: string): string => `${ref}${NAME}`;
export const namedRef = (ref: string): string => `${ref}${NAMED}`;
/** Where the words of a thing's own are: in itself, and in the names in its path. */
export function ownWords(ref: string): string[] {
  const at = ref.indexOf(":") + 1, names = ref.slice(at).split("/");
  return [ref, ...names.map((_, nth) => nameRef(ref.slice(0, at) + names.slice(0, nth + 1).join("/")))];
}
/** Where all the words it shows are: those, and what it has of other things. */
export const wordsIn = (ref: string): string[] => [...ownWords(ref), `${ref}${OTHERS}`, `${ref}${NAMED}`];

/** `ref` shows words of these things. Only what is kept to some services now is written down, each by where the words
 * were first. */
export function showWords(db: DatabaseSync, ref: string, sources: readonly string[]): void {
  if (sources.length) db.prepare(`INSERT INTO core_account_shown (ref, source)
    SELECT ?1, ref FROM core_account_things WHERE ref IN (SELECT value FROM json_each(?2))
    UNION SELECT ?1, source FROM core_account_shown WHERE ref IN (SELECT value FROM json_each(?2)) ON CONFLICT DO NOTHING`).run(ref, JSON.stringify(sources));
}
/** What a thing has of others is words of these alone: what was on a goal's page and is no more goes. */
export function showOthers(db: DatabaseSync, ref: string, sources: readonly string[]): void {
  const part = `${ref}${OTHERS}`;
  db.prepare("DELETE FROM core_account_shown WHERE ref = ?1 AND source NOT IN (SELECT value FROM json_each(?2)) AND source NOT IN (SELECT source FROM core_account_shown WHERE ref IN (SELECT value FROM json_each(?2)))").run(part, JSON.stringify(sources));
  showWords(db, part, sources);
}

const others = new AsyncLocalStorage<readonly string[]>();
/** What `work` writes has no words of the run acting now, or of the user: it puts these things on others (a link on a
 * goal's page), which from then on show what they say. */
export const withWordsOf = <T>(refs: readonly string[], work: () => T): T => others.run(refs, work);
/** A thing was written in `withWordsOf`. Answers whether it was. */
export function markOthers(db: DatabaseSync, ref: string): boolean {
  const from = others.getStore();
  if (from) showWords(db, `${ref}${OTHERS}`, from);
  return !!from;
}

/** Each thing that says something of an account, by itself or in words of another. */
const SAYING = "(SELECT ref, account FROM core_account_things UNION SELECT shown.ref, account FROM core_account_shown shown JOIN core_account_things ON core_account_things.ref = shown.source)";
/** Of these, the ones that say something of an account. */
export const thingsOfAccounts = (db: DatabaseSync, refs: readonly string[]): Set<string> => new Set(
  refs.length && db.prepare("SELECT 1 FROM core_account_things LIMIT 1").get()
    ? db.prepare(`SELECT DISTINCT ref FROM ${SAYING} WHERE ref IN (SELECT value FROM json_each(?))`).all(JSON.stringify(refs)).map((row) => row.ref as string) : []);
/** The accounts these things say something of. */
export const accountsIn = (db: DatabaseSync, refs: readonly string[]): string[] =>
  refs.length ? db.prepare(`SELECT DISTINCT account FROM ${SAYING} WHERE ref IN (SELECT value FROM json_each(?))`).all(JSON.stringify(refs)).map((row) => row.account as string) : [];

/** A thing (`?1`) and its parts, as SQL. */
const WHOLE = "(ref = ?1 OR substr(ref, 1, length(?1) + 1) = ?1 || '#')";
const KEEP_SHOWN = "INSERT INTO core_account_shown (ref, source) VALUES (?, ?) ON CONFLICT DO NOTHING";
const KEEP_THING = "INSERT INTO core_account_things (ref, account, run_id) VALUES (?, ?, ?) ON CONFLICT (ref, account) DO UPDATE SET run_id = excluded.run_id";

/** A thing was renamed or moved, and with `prefix` those below it: what is known of them goes along (refs.ts `followRefs`). */
export function followThings(db: DatabaseSync, from: string, to: string, prefix: string | null): void {
  const rows = db.prepare(`SELECT ref, account, run_id FROM core_account_things WHERE ${WHOLE} OR (?2 IS NOT NULL AND substr(ref, 1, length(?2)) = ?2)`).all(from, prefix);
  const now = (ref: string) => `${to}${ref.slice(from.length)}`;
  for (const { ref, account, run_id: run } of rows) {
    db.prepare("DELETE FROM core_account_things WHERE ref = ? AND account = ?").run(ref, account);
    db.prepare(KEEP_THING).run(now(ref as string), account, run);
  }
  const its = (ref: string) => ref === from || ref.startsWith(`${from}#`) || (prefix !== null && ref.startsWith(prefix));
  for (const row of db.prepare("SELECT ref, source FROM core_account_shown").all()) {
    const ref = row.ref as string, source = row.source as string;
    if (!its(ref) && !its(source)) continue;
    db.prepare("DELETE FROM core_account_shown WHERE ref = ? AND source = ?").run(ref, source);
    db.prepare(KEEP_SHOWN).run(its(ref) ? now(ref) : ref, its(source) ? now(source) : source);
  }
}

/** One thing's words go into another (`into`): it then says what the first says, and so does each part that came along. */
export function carryThings(db: DatabaseSync, from: string, into: string): void {
  for (const { ref, account, run_id: run } of db.prepare(`SELECT ref, account, run_id FROM core_account_things WHERE ${WHOLE}`).all(from)) db.prepare(KEEP_THING).run(`${into}${(ref as string).slice(from.length)}`, account, run);
  for (const { ref, source } of db.prepare(`SELECT ref, source FROM core_account_shown WHERE ${WHOLE}`).all(from)) db.prepare(KEEP_SHOWN).run(`${into}${(ref as string).slice(from.length)}`, source);
}

/** That a row is of one of these things, or of a part of one, as SQL. */
const OF_THESE = "EXISTS (SELECT 1 FROM json_each(?) one WHERE ref = one.value OR substr(ref, 1, length(one.value) + 1) = one.value || '#')";
/** What shows words of things that are no longer kept to anyone shows nothing. */
const prune = (db: DatabaseSync): void => { db.prepare("DELETE FROM core_account_shown WHERE source NOT IN (SELECT ref FROM core_account_things)").run(); };
/** These runs' work is settled: of what they wrote, what the user was `shown` is theirs now, or gone, but for what is
 * `left` to be taken. What they were not shown stays as it was: nobody has said that they keep it. */
export const thingsSettled = (db: DatabaseSync, account: string, runs: readonly string[], shown: readonly string[], left: readonly string[]): void => {
  db.prepare(`DELETE FROM core_account_things WHERE account = ? AND run_id IN (SELECT value FROM json_each(?)) AND ${OF_THESE} AND NOT ${OF_THESE}`).run(account, JSON.stringify(runs), JSON.stringify(shown), JSON.stringify(left));
  prune(db);
};
/** These are gone, or the user's. */
export const thingsTaken = (db: DatabaseSync, account: string, refs: readonly string[]): void => {
  db.prepare(`DELETE FROM core_account_things WHERE account = ? AND ${OF_THESE}`).run(account, JSON.stringify(refs));
  prune(db);
};
/** These are gone for good: another thing that comes to go by one of these names has nothing of them. */
export const thingsGone = (db: DatabaseSync, refs: readonly string[]): void => {
  const its = JSON.stringify(refs);
  db.prepare(`DELETE FROM core_account_things WHERE ${OF_THESE}`).run(its);
  db.prepare(`DELETE FROM core_account_shown WHERE ${OF_THESE}`).run(its);
  prune(db);
};
