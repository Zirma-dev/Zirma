/** What goes once an account the user connected is disconnected (docs/design/google-mcp.md §9). Google lets nothing read
 * through it be kept after that, in any form: not the copies, nor what Zirma said or wrote with them in mind.
 *
 * - What Zirma said goes by itself: in every conversation that read the account (account-reads.ts), all it was told and
 *   answered from the run that read it on, and what it proposed there. What the user said stays.
 * - So do the changes made at the account from here, and the reminders and lists the modules made of it (their `forget`).
 * - What Zirma wrote among the user's things from then on (`Work`) the user may keep as their own: they are shown it, and
 *   the modules take away what they do not keep.
 *
 * The engine's own copy of a conversation is the home node's to remove (server forget-account.ts). Doing any of this
 * again changes nothing.
 */
import { ASSISTANT_ACTOR, type CoreEvent, type Proposal } from "@zirma/protocol";
import { chatsThatRead, runsTold } from "./account-reads.ts";
import { titleFrom } from "./conversations.ts";
import { appendEvent, toEvent } from "./events.ts";
import { iso } from "./ids.ts";
import { deleteNoticesOfRuns } from "./notices.ts";
import { forgetOutbound } from "./outbound.ts";
import { deleteProposals, proposalsMadeBy } from "./proposals.ts";
import type { World } from "./world.ts";

/** What the runs that may know something of an account did to the user's things. */
export interface Work {
  runs: readonly string[];
  /** What they proposed, whatever came of it. */
  proposals: readonly Proposal[];
  /** What the log says was done, oldest first: by the runs themselves, and by the user's yes to a proposal of theirs. */
  events: readonly CoreEvent[];
}

const DONE = ["run", "proposal", "outbound", "conversation", "notice"].map((kind) => `kind NOT GLOB '${kind}.*'`).join(" AND ");
export function workAfterReading(world: World, account: string): Work {
  const runs = runsTold(world, account), proposals = proposalsMadeBy(world, runs);
  const events = world.db.prepare(`SELECT * FROM core_events WHERE ${DONE} AND (run_id IN (SELECT value FROM json_each(?)) OR id IN (SELECT value FROM json_each(?))) ORDER BY seq`)
    .all(JSON.stringify(runs), JSON.stringify(proposals.flatMap((proposal) => proposal.outcome?.receipts ?? []))).map(toEvent);
  return { runs, proposals, events };
}

/** What a run was told, how it went and what it asked: all in the words of what it read. */
const TELLING = ["run.step", "run.thought", "run.view", "run.handoff", "run.waiting", "run.answered"];

/** What Zirma was told of an account, and all it said from then on. */
export function clearTold(world: World, account: string): void {
  world.tx((db) => {
    const runs = runsTold(world, account), told = JSON.stringify(runs), by = (column: string) => `${column} IN (SELECT value FROM json_each(?1))`;
    deleteProposals(world, proposalsMadeBy(world, runs).map((proposal) => proposal.id));
    db.prepare(`UPDATE core_conversations SET unread_reply_id = NULL WHERE ${by("unread_reply_id")}`).run(told);
    deleteNoticesOfRuns(db, runs);
    db.prepare(`DELETE FROM core_events WHERE ${by("run_id")} AND kind IN (${TELLING.map((kind) => `'${kind}'`).join(", ")})`).run(told);
    db.prepare(`DELETE FROM core_run_sources WHERE ${by("run_id")}`).run(told);
    db.prepare(`DELETE FROM core_run_replies WHERE ${by("run_id")}`).run(told);
    db.prepare(`UPDATE core_runs SET outcome = json_set(json_remove(outcome, '$.reply', '$.replyTruncated'), '$.removed', json('true'))
      WHERE ${by("id")} AND json_extract(outcome, '$.reply') IS NOT NULL`).run(told);
    for (const { id, cleared } of chatsThatRead(world, account)) {
      if (cleared) continue;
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

/** How long a command's answer stays for a device that asks again (commands.ts), once it may hold an account's words. */
const ASKED_AGAIN_MS = 10 * 60_000;

/** The pages that show an account's things: a question asked there says what was open. */
const ITS_PAGES = ["calendar", "mail"].map((module) => `json_extract(context, '$.view') GLOB '${module}.*'`).join(" OR ");

/** What was changed at an account from here, and proposed to be, and what its pages showed when something was asked. */
export function clearChanges(world: World, account: string): void {
  world.tx((db) => {
    forgetOutbound(world, account);
    deleteProposals(world, db.prepare("SELECT id FROM core_proposals WHERE EXISTS (SELECT 1 FROM json_each(steps) step WHERE json_extract(step.value, '$.input.account') = ?)").all(account).map((row) => row.id as string));
    db.prepare("UPDATE core_runs SET context = json_remove(context, '$.summary') WHERE json_extract(context, '$.summary') IS NOT NULL").run();
    db.prepare(`UPDATE core_runs SET context = json_remove(context, '$.open.title', '$.selection.title', '$.selection.text') WHERE ${ITS_PAGES}`).run();
    db.prepare("DELETE FROM core_commands WHERE at < ?").run(iso(world.now() - ASKED_AGAIN_MS));
  });
}
