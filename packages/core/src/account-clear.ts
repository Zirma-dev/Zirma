/** What goes once an account the user connected is disconnected (docs/design/google-mcp.md §9). Google lets nothing read
 * through it be kept after that, in any form: not the copies, nor what Zirma said or wrote with them in mind.
 *
 * - What Zirma said goes by itself: in every conversation that read the account (account-reads.ts), all it was told and
 *   answered from the run that read it on, and what it proposed there, with the changes outside that came of it. What the
 *   user said stays.
 * - So do the changes made at the account from here, and the reminders and lists the modules made of it (their `forget`).
 * - What Zirma wrote among the user's things from then on (`Work`) the user may keep as their own: they are shown it, and
 *   the modules take away what they do not keep.
 *
 * Clearing is for what was read until now. What was done in that time is written down by ids (core_account_work) before
 * the rest goes, so that the user can still be asked about it, and what goes can still be taken where it could not be
 * reached; the conversations are then done with, and what is said in them later is never taken for more of it.
 *
 * The engine's own copy of a conversation is the home node's to remove (server forget-account.ts). Doing any of this
 * again changes nothing.
 */
import { ASSISTANT_ACTOR, type CoreEvent, type Wrote } from "@zirma/protocol";
import { chatsThatRead, runsTold } from "./account-reads.ts";
import { thingsSettled, thingsTaken } from "./account-things.ts";
import { forgetAnswers } from "./commands.ts";
import { titleFrom } from "./conversations.ts";
import { appendEvent, eventsAbout, LOGGED, toEvent } from "./events.ts";
import { deleteNoticesOfRuns } from "./notices.ts";
import { forgetOutbound, forgetProposedOutbound } from "./outbound.ts";
import { deleteProposals, proposalsMadeBy } from "./proposals.ts";
import type { World } from "./world.ts";

/** What the runs that may know something of an account did to the user's things. */
export interface Work {
  runs: readonly string[];
  /** The marks of the steps they proposed (a step's `input.mark`), by which a module knows what came of the user's yes. */
  marks: readonly string[];
  /** What the log says was done, oldest first: by the runs themselves, and by the user's yes to a proposal of theirs. */
  events: readonly CoreEvent[];
}

/** One thing of `Work`, as the user is asked about it. `also`: the other refs its words are kept by (account-things.ts). */
export interface Written extends Wrote { also?: readonly string[] }
/** What a thing said before this work changed it: its changes there, oldest first, each `[before, after]`. Null when it
 * says something else by now, which is the user's, or when the log has only the start of what it said. */
export function saidBefore(changes: readonly (readonly [unknown, unknown])[], now: string | undefined, upTo = LOGGED): string | null {
  let said = now ?? "";
  for (const [before, after] of [...changes].reverse()) {
    if (said.slice(0, upTo) !== (after ?? "") || typeof (before ?? "") !== "string" || (before as string | null ?? "").length >= upTo) return null;
    said = before as string | null ?? "";
  }
  return said;
}

/** Whether someone else changed a thing's words after this work first did (`worded`: an event that says so): what it says
 * is not all Zirma's. */
export function writtenSince(world: World, { events }: Work, subject: string, worded: (event: CoreEvent) => boolean): boolean {
  const first = events.find((event) => event.subject === subject), its = new Set(events.map((event) => event.id));
  return !!first && eventsAbout(world, { after: first.seq, subjects: [subject], limit: 500 }).some((event) => !its.has(event.id) && worded(event));
}

/** The ids `Work` is found by again. */
interface Traces { runs: string[]; marks: string[]; events: string[] }

const DONE = ["run", "proposal", "outbound", "conversation", "notice"].map((kind) => `kind NOT GLOB '${kind}.*'`).join(" AND ");

/** What the conversations that read it left, as far as it is still there. */
function tracesOf(world: World, account: string, upTo?: number): Traces {
  const runs = runsTold(world, account, upTo), proposals = proposalsMadeBy(world, runs);
  const marks = proposals.flatMap(({ steps }) => steps.flatMap(({ input }) => (input && typeof input === "object" && "mark" in input && typeof input.mark === "string" ? [input.mark] : [])));
  return { runs, marks, events: proposals.flatMap((proposal) => proposal.outcome?.receipts ?? []) };
}

/** What was done after reading an account and is not settled: what the user has not been asked about yet, or, `decided`,
 * what they have said goes and is still to be taken. */
export function workAfterReading(world: World, account: string, decided = false): Work {
  const kept = (kind: string) => world.db.prepare("SELECT id FROM core_account_work WHERE account = ? AND kind = ? AND decided = ?").all(account, kind, Number(decided)).map((row) => row.id as string);
  const now = decided ? { runs: [], marks: [], events: [] } : tracesOf(world, account);
  const all = (kind: string, more: readonly string[]) => [...new Set([...kept(kind), ...more])];
  const runs = all("run", now.runs);
  const events = world.db.prepare(`SELECT * FROM core_events WHERE ${DONE} AND (run_id IN (SELECT value FROM json_each(?)) OR id IN (SELECT value FROM json_each(?))) ORDER BY seq`)
    .all(JSON.stringify(runs), JSON.stringify(all("event", now.events))).map(toEvent);
  return { runs, marks: all("mark", now.marks), events };
}

const KEEP_WORK = "INSERT INTO core_account_work (account, kind, id, decided) SELECT ?, ?, value, ? FROM json_each(?) WHERE true ON CONFLICT DO NOTHING";

/** The user has said what goes of what was done. `shown`: what they were asked about, by every ref it goes by. `left`: what
 * of that could not be reached now (`Wrote.ref`, which for a page is its name); it is to be taken later. */
export function settleWork(world: World, account: string, { shown, left = [] }: { shown: readonly string[]; left?: readonly string[] }): void {
  world.tx((db) => {
    db.prepare(KEEP_WORK).run(account, "take", 1, JSON.stringify(left));
    thingsSettled(db, account, db.prepare("SELECT id FROM core_account_work WHERE account = ? AND kind = 'run'").all(account).map((row) => row.id as string), shown, [...workLeft(world).get(account) ?? []]);
    const waits = db.prepare("SELECT 1 FROM core_account_work WHERE account = ? AND kind = 'take'").get(account);
    db.prepare(waits ? "UPDATE core_account_work SET decided = 1 WHERE account = ?" : "DELETE FROM core_account_work WHERE account = ?").run(account);
  });
}
/** What is still to be taken, by account. */
export function workLeft(world: World): Map<string, string[]> {
  const left = new Map<string, string[]>();
  for (const { account, id } of world.db.prepare("SELECT account, id FROM core_account_work WHERE kind = 'take'").all()) left.set(account as string, [...(left.get(account as string) ?? []), id as string]);
  return left;
}
/** These were reached: each is gone, or has become the user's. `all`: by every ref they go by. */
export function workTaken(world: World, account: string, refs: readonly string[], all: readonly string[] = refs): void {
  world.tx((db) => {
    thingsTaken(db, account, [...refs, ...all]);
    db.prepare("DELETE FROM core_account_work WHERE account = ? AND kind = 'take' AND id IN (SELECT value FROM json_each(?))").run(account, JSON.stringify(refs));
    if (!workLeft(world).has(account)) db.prepare("DELETE FROM core_account_work WHERE account = ? AND decided = 1").run(account);
  });
}

/** What a run was told, how it went and what it asked: all in the words of what it read. */
const TELLING = ["run.step", "run.thought", "run.view", "run.handoff", "run.waiting", "run.answered"];

/** What Zirma was told of an account, and all it said from then on, with what it proposed at the account: its AI can
 * change nothing there any more. */
export function clearTold(world: World, account: string, upTo?: number): void {
  world.tx((db) => {
    const traces = tracesOf(world, account, upTo), { runs } = traces;
    for (const [kind, ids] of [["run", runs], ["mark", traces.marks], ["event", traces.events]] as const) db.prepare(KEEP_WORK).run(account, kind, 0, JSON.stringify(ids));
    const told = JSON.stringify(runs), by = (column: string) => `${column} IN (SELECT value FROM json_each(?1))`;
    deleteProposals(world, [...proposalsMadeBy(world, runs).map((proposal) => proposal.id), ...proposedAt(world, account, true)]);
    forgetProposedOutbound(world, account);
    db.prepare(`UPDATE core_conversations SET unread_reply_id = NULL WHERE ${by("unread_reply_id")}`).run(told);
    deleteNoticesOfRuns(db, runs);
    db.prepare(`DELETE FROM core_events WHERE ${by("run_id")} AND kind IN (${TELLING.map((kind) => `'${kind}'`).join(", ")})`).run(told);
    db.prepare(`DELETE FROM core_run_sources WHERE ${by("run_id")}`).run(told);
    db.prepare(`DELETE FROM core_run_replies WHERE ${by("run_id")}`).run(told);
    const chats = chatsThatRead(world, account, upTo);
    forgetAnswers(world, { subjects: [...runs.map((id) => `run:${id}`), ...chats.map((id) => `conversation:${id}`)] });
    db.prepare(`UPDATE core_runs SET outcome = json_set(json_remove(outcome, '$.reply', '$.replyTruncated'), '$.removed', json('true'))
      WHERE ${by("id")} AND json_extract(outcome, '$.reply') IS NOT NULL`).run(told);
    for (const id of chats) {
      untitle(world, id, runs);
      appendEvent(db, { kind: "conversation.cleared", subject: `conversation:${id}`, runId: null, payload: {}, now: world.now() });
    }
  });
}

/** A title a model wrote after the first answer (server titles.ts), when that answer is gone: back to the user's words. */
function untitle(world: World, id: string, told: readonly string[]): void {
  const first = world.db.prepare("SELECT id, goal FROM core_runs WHERE conversation_id = ? AND automation_id IS NULL ORDER BY created_at, rowid LIMIT 1").get(id);
  if (!first || !told.includes(first.id as string)) return;
  const renamed = world.db.prepare("SELECT actor FROM core_events WHERE subject = ? AND kind = 'conversation.renamed' ORDER BY seq DESC LIMIT 1").get(`conversation:${id}`);
  if (!renamed) return;
  if (renamed.actor === ASSISTANT_ACTOR) world.db.prepare("UPDATE core_conversations SET title = ? WHERE id = ?").run(titleFrom(first.goal as string), id);
  world.db.prepare("DELETE FROM core_events WHERE subject = ? AND kind = 'conversation.renamed'").run(`conversation:${id}`);
}

/** The proposals with a change at the account; the open ones alone, if asked. */
const proposedAt = (world: World, account: string, open = false): string[] =>
  world.db.prepare(`SELECT id FROM core_proposals WHERE ${open ? "state = 'open' AND " : ""}EXISTS (SELECT 1 FROM json_each(steps) step WHERE json_extract(step.value, '$.input.account') = ?)`).all(account).map((row) => row.id as string);

/** The pages that show an account's things: a question asked there says what was open, and in a few words what is there. */
const ITS_PAGES = ["json_extract(context, '$.view') = 'core.today'", ...["calendar", "mail"].map((module) => `json_extract(context, '$.view') GLOB '${module}.*'`)].join(" OR ");

/** What was changed at an account from here, and proposed to be, and what its pages showed when something was asked. */
export function clearChanges(world: World, account: string): void {
  world.tx((db) => {
    forgetOutbound(world, account);
    deleteProposals(world, proposedAt(world, account));
    db.prepare(`UPDATE core_runs SET context = json_remove(context, '$.summary', '$.open.title', '$.selection.title', '$.selection.text') WHERE ${ITS_PAGES}`).run();
    forgetAnswers(world, { account });
  });
}
