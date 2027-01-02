/** Which conversations were told something of an account the user connected (docs/design/google-mcp.md §3, §9).
 *
 * Google lets what Zirma's own client reads go only to an AI service that does not learn from it. So a conversation that
 * read an account that way is `guarded`: from then on only a service on the list may be given its words, in the
 * conversation itself or by looking back at it from another, which then is guarded too. Every conversation that read an
 * account is kept here, guarded or not, with the run that read it first: nothing read may be kept once the account is
 * disconnected, and every answer from that run on may say what it read.
 *
 * The list is data the home node gives (ReadersGuard); which service a run's words go to is the engine's to say, by the
 * address it sends them to (AiService), not by a name that could stand for any address.
 */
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

/** The condition that a conversation (`id`, an SQL expression) is guarded. */
export const GUARDED = (id: string) => `EXISTS (SELECT 1 FROM core_account_reads ar WHERE ar.conversation_id = ${id} AND ar.guarded = 1 AND ar.cleared = 0)`;
export const isGuarded = (world: World, conversationId: string): boolean => world.db.prepare(`SELECT ${GUARDED("?")} AS guarded`).get(conversationId)!.guarded === 1;

/** Whether a conversation was told something of an account, guarded or not: its words are for a run only through the
 * tools that read past chats, which keep that run to the same rules (`carryAccountReads`). */
export const hasReadAccount = (world: World, conversationId: string): boolean => !!world.db.prepare("SELECT 1 FROM core_account_reads WHERE conversation_id = ? AND cleared = 0").get(conversationId);

/** The run acting now and its conversation; null outside one. */
function acting(world: World): { run: string; conversation: string } | null {
  const run = coreContext()?.run;
  return run ? { run: run.id, conversation: getRun(world, run.id).run.conversationId } : null;
}

const KEEP = `INSERT INTO core_account_reads (conversation_id, account, first_run_id, guarded, read_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (conversation_id, account) DO UPDATE SET guarded = max(guarded, excluded.guarded), read_at = excluded.read_at, cleared = 0`;

/** The run acting now is about to be told something of an account. Nothing outside a run: no model is told. */
export function noteAccountRead(world: World, account: string, guarded: boolean): void {
  const here = acting(world);
  if (here) world.tx((db) => { db.prepare(KEEP).run(here.conversation, account, here.run, Number(guarded), new Date(world.now()).toISOString()); });
}

/** The run acting now is told words of these conversations: what they read, its own has read too. */
export function carryAccountReads(world: World, from: readonly string[]): void {
  const here = acting(world);
  if (!here) return;
  const read = world.db.prepare("SELECT account, guarded FROM core_account_reads WHERE conversation_id = ? AND cleared = 0");
  const rows = [...new Set(from)].filter((id) => id !== here.conversation).flatMap((id) => read.all(id));
  if (rows.length) world.tx((db) => { for (const row of rows) db.prepare(KEEP).run(here.conversation, row.account, here.run, row.guarded, new Date(world.now()).toISOString()); });
}

/** The conversations that were told something of an account, the latest first. `cleared`: nothing of it is left there. */
export const chatsThatRead = (world: World, account: string): Array<{ id: string; cleared: boolean }> =>
  world.db.prepare("SELECT conversation_id AS id, cleared FROM core_account_reads WHERE account = ? ORDER BY read_at DESC, rowid DESC").all(account)
    .map((row) => ({ id: row.id as string, cleared: row.cleared === 1 }));

/** The runs that may know something of an account: the first of each conversation that read it, and every one after. */
export const runsTold = (world: World, account: string): string[] =>
  world.db.prepare(`SELECT r.id FROM core_account_reads ar JOIN core_runs first ON first.id = ar.first_run_id
    JOIN core_runs r ON r.conversation_id = ar.conversation_id AND r.rowid >= first.rowid WHERE ar.account = ? ORDER BY r.rowid`).all(account).map((row) => row.id as string);

/** Nothing read of the account is left, until one of them reads it again. `gone`: nor is it asked about any more. */
export const readsCleared = (world: World, account: string, gone: boolean): void => {
  world.tx((db) => { db.prepare(gone ? "DELETE FROM core_account_reads WHERE account = ?" : "UPDATE core_account_reads SET cleared = 1 WHERE account = ?").run(account); });
};
/** The accounts something read of is still kept. */
export const accountsRead = (world: World): string[] => world.db.prepare("SELECT DISTINCT account FROM core_account_reads WHERE cleared = 0").all().map((row) => row.account as string);
