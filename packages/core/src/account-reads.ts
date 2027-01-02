/** Which conversations were told something of an account the user connected (docs/design/google-mcp.md §3, §9).
 *
 * Google lets what Zirma's own client reads go only to an AI service that does not learn from it. So a conversation that
 * read an account that way is `guarded`: from then on only a service on the list may be given its words, in the
 * conversation itself or by looking back at it from another, which then is guarded too. Every conversation that read an
 * account is kept here, guarded or not, with the run that read it first: nothing read may be kept once the account is
 * disconnected, and every answer from that run on may say what it read. Once all that is gone the conversation is no
 * longer here, and what is said in it from then on is none of this, until it reads the account again.
 *
 * What a guarded conversation wrote among the user's things says something of the account too (account-things.ts). It is
 * told to a service on the list alone, and the conversation it is told in is guarded from then on (`mayTell`).
 *
 * The list is data the home node gives (ReadersGuard); which service a run's words go to is the engine's to say, by the
 * address it sends them to (AiService), not by a name that could stand for any address.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { accountsIn, carryThings, GUARDED, markWritten, showOthers, showWords, thingsGone, thingsOfAccounts, type WrittenBy } from "./account-things.ts";
import { coreContext } from "./context.ts";
import { getRun } from "./runs.ts";
import type { World } from "./world.ts";

/** An AI service as the engine is set up to ask it. `origin`: the address the requests go to. `access`: with an API key,
 * or with the sign-in of a subscription. `denies`: each request asks it to pass the words to no one who keeps or
 * learns from them, for a service that hands them on. */
export interface AiService { provider: string; origin: string; access: "key" | "subscription"; denies?: true }

/** What keeps an account's words to the services on the list. */
export interface ReadersGuard {
  readers: readonly AiService[];
  /** Whether a run could read an account that way now: then a service that can be asked to pass its words on to no one
   * who learns from them is asked to, from the run's first request. */
  on(): boolean;
}

/** Whether `by` is one of the services on the list. One that only counts when asked to deny counts only when it was. */
export const readBy = (readers: readonly AiService[], by: AiService | undefined): boolean => !!by && readers.some((one) =>
  one.provider === by.provider && one.origin === by.origin && one.access === by.access && (!one.denies || by.denies === true));

export const isGuarded = (world: World, conversationId: string): boolean => world.db.prepare(`SELECT ${GUARDED("?")} AS guarded`).get(conversationId)!.guarded === 1;

/** Whether a conversation was told something of an account, guarded or not: its words are for a run only through the
 * tools that read past chats, which keep that run to the same rules (`carryAccountReads`). */
export const hasReadAccount = (world: World, conversationId: string): boolean => !!world.db.prepare("SELECT 1 FROM core_account_reads WHERE conversation_id = ?").get(conversationId);

/** The run acting now and its conversation; null outside one. */
function acting(world: World): { run: string; conversation: string } | null {
  const run = coreContext()?.run;
  return run ? { run: run.id, conversation: getRun(world, run.id).run.conversationId } : null;
}

const KEEP = `INSERT INTO core_account_reads (conversation_id, account, first_run_id, guarded, read_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (conversation_id, account) DO UPDATE SET guarded = max(guarded, excluded.guarded), read_at = excluded.read_at`;

/** The run acting now is about to be told something of an account. Nothing outside a run: no model is told. */
export function noteAccountRead(world: World, account: string, guarded: boolean): void {
  const here = acting(world);
  if (here) world.tx((db) => { db.prepare(KEEP).run(here.conversation, account, here.run, Number(guarded), new Date(world.now()).toISOString()); });
}

/** The run acting now is told words of these conversations: what they read, its own has read too. */
export function carryAccountReads(world: World, from: readonly string[]): void {
  const here = acting(world);
  if (!here) return;
  const read = world.db.prepare("SELECT account, guarded FROM core_account_reads WHERE conversation_id = ?");
  const rows = [...new Set(from)].filter((id) => id !== here.conversation).flatMap((id) => read.all(id));
  if (rows.length) world.tx((db) => { for (const row of rows) db.prepare(KEEP).run(here.conversation, row.account, here.run, row.guarded, new Date(world.now()).toISOString()); });
}

const telling = new AsyncLocalStorage<{ listed: boolean }>();
/** What `work` makes is for a model to read: a tool's answer, a run's instructions, a job's request. `listed`: it goes to
 * a service on the list; false too while nobody knows yet which one it goes to. */
export const forModel = <T>(listed: boolean, work: () => T): T => telling.run({ listed }, work);

/** Whether what is being made may say what these things say (`<module>:<id>`): always for the user's own eyes; for a
 * model, when they say nothing of a guarded account or it is on a service on the list, whose conversation then has read
 * what they were written from. What it may not be told is left out, as if it were not there, and that something was left
 * out is said (module-kit `leftOut`). */
export function mayTell(world: World, ...refs: readonly string[]): boolean {
  const model = telling.getStore(), accounts = model ? accountsIn(world.db, refs) : [];
  if (!accounts.length) return true;
  if (model!.listed) for (const account of accounts) noteAccountRead(world, account, true);
  return model!.listed;
}

/** Of these, the ones that are there for a model: those it may be told of, without telling it yet. Among them it finds
 * what it names; `mayTell` comes as their words are given to it. */
export function inSight<T>(world: World, items: readonly T[], refsOf: (item: T) => readonly string[]): T[] {
  const model = telling.getStore();
  const kept = model && !model.listed ? thingsOfAccounts(world.db, items.flatMap(refsOf)) : new Set<string>();
  return kept.size ? items.filter((item) => !refsOf(item).some((ref) => kept.has(ref))) : [...items];
}

/** Whether what is being made may say something of a conversation (its title, its words), as `mayTell` for a thing. */
export function mayTellChat(world: World, conversationId: string): boolean {
  const model = telling.getStore();
  if (!model || !isGuarded(world, conversationId)) return true;
  if (model.listed) carryAccountReads(world, [conversationId]);
  return model.listed;
}

/** These things were given words that come from elsewhere than the run acting now: the run or the conversation of an
 * answer the user put there, the run whose version they said yes to. */
export function writtenBy(world: World, by: WrittenBy, ...refs: readonly string[]): void {
  world.tx((db) => { for (const ref of refs) markWritten(db, ref, by); });
}
/** What this thing says is now said by these too: a suggestion taken, a page's lines moved to another. */
export function carryThing(world: World, from: string, ...into: readonly string[]): void {
  world.tx((db) => { for (const ref of into) carryThings(db, from, ref); });
}

/** What a thing has of others is words of these alone now: the links and the pages on a goal's page. */
export function nowShows(world: World, ref: string, sources: readonly string[]): void {
  world.tx((db) => showOthers(db, ref, sources));
}
/** This part of a thing has words of these too: a link in a page, that now says the name its page was given. */
export function alsoShows(world: World, part: string, sources: readonly string[]): void {
  world.tx((db) => showWords(db, part, sources));
}
/** These things are gone for good, and nothing brings them back. */
export function thingGone(world: World, ...refs: readonly string[]): void {
  world.tx((db) => thingsGone(db, refs));
}
/** Whether any of these says something of an account, whoever is being told. */
export const saysOfAccount = (world: World, refs: readonly string[]): boolean => accountsIn(world.db, refs).length > 0;

/** Of these, the ones a model is now told of (`mayTell`, all at once), and how many were left out. */
export function tellable<T>(world: World, items: readonly T[], refsOf: (item: T) => readonly string[]): { told: T[]; left: number } {
  const told = inSight(world, items, refsOf);
  if (told.length) mayTell(world, ...told.flatMap(refsOf));
  return { told, left: items.length - told.length };
}

/** A run is about to be asked with words of these things (the page that was open, the automation it carries out): only a
 * service on the list may be, and its conversation has read what they were written from. Answers how to take that back,
 * for when no service was asked after all; null when they say nothing of a guarded account. */
export function askWith(world: World, run: { id: string; conversationId: string }, refs: readonly string[]): (() => void) | null {
  const accounts = accountsIn(world.db, refs);
  if (!accounts.length) return null;
  return world.tx((db) => {
    const before = new Map(db.prepare("SELECT account, guarded FROM core_account_reads WHERE conversation_id = ?").all(run.conversationId).map((row) => [row.account as string, row.guarded as number]));
    for (const account of accounts) db.prepare(KEEP).run(run.conversationId, account, run.id, 1, new Date(world.now()).toISOString());
    return () => world.tx(() => {
      for (const account of accounts) {
        if (!before.has(account)) db.prepare("DELETE FROM core_account_reads WHERE conversation_id = ? AND account = ? AND first_run_id = ?").run(run.conversationId, account, run.id);
        else if (!before.get(account)) db.prepare("UPDATE core_account_reads SET guarded = 0 WHERE conversation_id = ? AND account = ?").run(run.conversationId, account);
      }
    });
  });
}

/** A place in the order runs were submitted in: what read an account again after that, for a new access, is not part of
 * what is being cleared (server forget-account.ts). */
export const runsSoFar = (world: World): number => world.db.prepare("SELECT COALESCE(MAX(rowid), 0) AS last FROM core_runs").get()!.last as number;
const UP_TO = "JOIN core_runs first ON first.id = ar.first_run_id AND first.rowid <= ?2 WHERE ar.account = ?1";

/** The conversations that were told something of an account, the latest first: the ones whose reading began by `upTo`. */
export const chatsThatRead = (world: World, account: string, upTo = Number.MAX_SAFE_INTEGER): string[] =>
  world.db.prepare(`SELECT ar.conversation_id AS id FROM core_account_reads ar ${UP_TO} ORDER BY ar.read_at DESC, ar.rowid DESC`).all(account, upTo).map((row) => row.id as string);

/** The runs that may know something of an account: the first of each conversation that read it, and every one after. */
export const runsTold = (world: World, account: string, upTo = Number.MAX_SAFE_INTEGER): string[] =>
  world.db.prepare(`SELECT r.id FROM core_account_reads ar ${UP_TO.replace(" WHERE", " JOIN core_runs r ON r.conversation_id = ar.conversation_id AND r.rowid >= first.rowid WHERE")} ORDER BY r.rowid`)
    .all(account, upTo).map((row) => row.id as string);

/** Nothing read of the account is left in these conversations. */
export const readsCleared = (world: World, account: string, upTo = Number.MAX_SAFE_INTEGER): void => {
  world.tx((db) => { db.prepare("DELETE FROM core_account_reads WHERE account = ? AND conversation_id IN (SELECT value FROM json_each(?))").run(account, JSON.stringify(chatsThatRead(world, account, upTo))); });
};
/** The accounts something read of is still kept. */
export const accountsRead = (world: World): string[] => world.db.prepare("SELECT DISTINCT account FROM core_account_reads").all().map((row) => row.account as string);
