/** Outbound: changes Zirma makes outside the home node, such as an event in the user's Google Calendar or an email
 * sent from their Gmail. The decision (a proposal accepted, a click) commits together with this record; delivering it
 * is a later step, done by the module that knows the service, and it can fail without undoing the decision.
 *
 *   queued → sending → done | failed | unknown
 *
 * Nothing goes out twice. A delivery that was cut off while `sending` (the home node stopped) becomes `unknown`, and is
 * retried only when its module said the action is idempotent (an event created under its own id, say); an email is
 * never resent, and the user is asked to check. Every ending is a notice, so the user hears how it went; except that
 * a change they made with their own hands (`quiet`) is only told when it did not go through, and the changes one
 * proposal made are told together: what went through is one notice once the last of them has ended (a plan of eleven
 * events is one "done", not eleven), while each that failed or may not have happened is told on its own.
 *
 * The service may ask the user something first (Google does, before a change an AI made that others hear of). The change
 * then goes back in the queue with the question, which the user is told, and is not sent again until they answer.
 */
import type { DatabaseSync } from "node:sqlite";
import { coreContext } from "./context.ts";
import { forgetEvents, recordDomainEvent } from "./events.ts";
import { iso, newId } from "./ids.ts";
import { createNotice, settleNotices } from "./notices.ts";
import type { World } from "./world.ts";

export const OUTBOUND_STATES = ["queued", "sending", "done", "failed", "unknown"] as const;
export type OutboundState = (typeof OUTBOUND_STATES)[number];
/** An idempotent delivery that keeps failing for reasons other than a refusal is given up after this many tries. */
export const OUTBOUND_MAX_ATTEMPTS = 5;

/** What a service asks the user before it makes a change, in its own words, and the answers it takes. `asked`: which of
 * the questions about this change it is, left out for the first (askOutbound counts). */
export interface OutboundQuestion { message: string; choices: Array<{ value: string; refuses?: boolean }>; asked?: number }

export interface Outbound {
  id: string;
  /** The module that delivers it, and what it does there (`calendar`, `add`). */
  module: string;
  action: string;
  payload: unknown;
  /** What it does, in the user's words. */
  preview: string;
  /** The whole of it, when there is more to read (an email's text). */
  detail: string | null;
  /** Safe to deliver again after a cut-off delivery. */
  idempotent: boolean;
  /** The proposal whose yes this is, if it came from one. */
  proposalId: string | null;
  /** The user made it themselves, in place: they are told only if it fails or may not have happened. */
  quiet: boolean;
  state: OutboundState;
  attempts: number;
  error: string | null;
  result: unknown;
  /** Asked by the service, and, once the user chose, what they answered. Without an answer the change waits. */
  question: OutboundQuestion | null;
  answer: string | null;
  createdAt: string;
  updatedAt: string;
}

function toOutbound(row: Record<string, unknown>): Outbound {
  return {
    id: row.id as string, module: row.module as string, action: row.action as string, payload: JSON.parse(row.payload as string),
    preview: row.preview as string, detail: row.detail as string | null, idempotent: row.idempotent === 1, proposalId: row.proposal_id as string | null, quiet: row.quiet === 1, state: row.state as OutboundState,
    attempts: row.attempts as number, error: row.error as string | null, result: row.result ? JSON.parse(row.result as string) : null,
    question: row.question ? JSON.parse(row.question as string) as OutboundQuestion : null, answer: row.answer as string | null,
    createdAt: row.created_at as string, updatedAt: row.updated_at as string,
  };
}

function load(db: DatabaseSync, id: string): Outbound {
  const row = db.prepare("SELECT * FROM core_outbound WHERE id = ?").get(id);
  if (!row) throw new Error("No such outbound change");
  return toOutbound(row);
}

export function getOutbound(world: World, id: string): Outbound {
  return load(world.db, id);
}

/** Oldest first. `module` and `action` narrow it to one kind of change (`calendar`, `add`); `since` to what was made at
 * or after that time (an ISO time, as `createdAt`); `latest` to the newest that many of those, still oldest first. A
 * page that shows the last few reads only those, however long the history grows. */
export function listOutbound(world: World, options: { module?: string; action?: string; states?: OutboundState[]; since?: string; latest?: number } = {}): Outbound[] {
  // Only the conditions asked for are written, so SQLite can read them off core_outbound_queue (module, state,
  // created_at) instead of going through every change ever made.
  const conditions = ["state IN (SELECT value FROM json_each(?))"];
  const args: (string | number)[] = [JSON.stringify(options.states ?? OUTBOUND_STATES)];
  if (options.module !== undefined) { conditions.push("module = ?"); args.push(options.module); }
  if (options.action !== undefined) { conditions.push("action = ?"); args.push(options.action); }
  if (options.since !== undefined) { conditions.push("created_at >= ?"); args.push(options.since); }
  const where = conditions.join(" AND ");
  if (options.latest === undefined) return world.db.prepare(`SELECT * FROM core_outbound WHERE ${where} ORDER BY created_at, rowid`).all(...args).map(toOutbound);
  // Newest first to take the last few; the same order as above, read backwards, so two made in one instant keep theirs.
  return world.db.prepare(`SELECT * FROM core_outbound WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
    .all(...args, Math.max(0, Math.floor(options.latest))).map(toOutbound).reverse();
}

/** Records a change to deliver. Inside the caller's transaction (an op, a proposal's step), so it commits with the
 * decision or not at all. */
export function enqueueOutbound(world: World, input: {
  module: string; action: string; payload: unknown; preview: string; detail?: string; idempotent: boolean; quiet?: boolean; now?: number;
  /** Wait until this earlier outbound reaches a terminal state, including after retries or a restart. */
  afterId?: string;
}): Outbound {
  const now = input.now ?? world.now();
  const preview = input.preview.trim().slice(0, 300);
  if (!preview) throw new Error("An outbound change needs a preview");
  return world.tx((db) => {
    const id = newId();
    const proposalId = coreContext()?.proposalId ?? null;
    db.prepare(`INSERT INTO core_outbound (id, module, action, payload, preview, detail, idempotent, proposal_id, quiet, state, attempts, created_at, updated_at, after_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`)
      .run(id, input.module, input.action, JSON.stringify(input.payload ?? null), preview, input.detail?.slice(0, 20_000) ?? null, input.idempotent ? 1 : 0, proposalId, input.quiet ? 1 : 0, iso(now), iso(now), input.afterId ?? null);
    recordDomainEvent(world, { kind: "outbound.queued", subject: `outbound:${id}`, payload: { outboundId: id, module: input.module, action: input.action, preview }, now });
    return load(db, id);
  });
}

/** Waiting to go out, and not for the user's answer. */
const READY = "state = 'queued' AND (question IS NULL OR answer IS NOT NULL)";

/** The modules with a change that may go out now. */
export function outboundReady(world: World): Set<string> {
  return new Set(world.db.prepare(`SELECT DISTINCT module FROM core_outbound WHERE ${READY}`).all().map((row) => row.module as string));
}

/** The oldest change waiting for this module, now marked as being sent; `skip` leaves out ones already tried in this
 * pass. Null when there is none. */
export function claimOutbound(world: World, module: string, skip: ReadonlySet<string> = new Set(), now: number = world.now()): Outbound | null {
  return world.tx((db) => {
    const row = db.prepare(`SELECT id FROM core_outbound AS next WHERE module = ? AND ${READY} AND id NOT IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM core_outbound AS prior WHERE prior.id = next.after_id AND prior.state IN ('queued', 'sending'))
      ORDER BY created_at, rowid LIMIT 1`).get(module, JSON.stringify([...skip]));
    if (!row) return null;
    db.prepare("UPDATE core_outbound SET state = 'sending', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(iso(now), row.id as string);
    return load(db, row.id as string);
  });
}

function end(world: World, db: DatabaseSync, outbound: Outbound, state: "done" | "failed" | "unknown", extra: { error?: string; result?: unknown }, now: number, told = true): Outbound {
  db.prepare("UPDATE core_outbound SET state = ?, error = ?, result = ?, updated_at = ? WHERE id = ?")
    .run(state, extra.error?.slice(0, 500) ?? null, extra.result === undefined ? null : JSON.stringify(extra.result), iso(now), outbound.id);
  const event = recordDomainEvent(world, {
    kind: `outbound.${state}`, subject: `outbound:${outbound.id}`, now,
    payload: { outboundId: outbound.id, module: outbound.module, action: outbound.action, preview: outbound.preview, ...(extra.error ? { error: extra.error.slice(0, 300) } : {}) },
  });
  // A change that went through is not told: its proposal and its page say so (docs/design/status-and-speech.md). One
  // that was refused or may not have happened waits on the user.
  if (state !== "done" && told) tell(db, event.seq, outbound, state, extra.error, now);
  return load(db, outbound.id);
}

/** The account a person needs when checking a Gmail send or Calendar change. Other payloads stay private. */
function accountOf(outbound: Outbound): string | null {
  const googleAction = (outbound.module === "mail" && outbound.action === "send") || outbound.module === "calendar";
  const input = outbound.payload;
  return googleAction && input && typeof input === "object" && "account" in input && typeof input.account === "string" ? input.account : null;
}

function tell(db: DatabaseSync, eventSeq: number, outbound: Outbound, state: OutboundState, error: string | undefined, now: number): void {
  const account = accountOf(outbound);
  createNotice(db, {
    eventSeq, kind: "outbound", now,
    payload: {
      outboundId: outbound.id, module: outbound.module, action: outbound.action, state, preview: outbound.preview,
      ...(account ? { account } : {}), ...(outbound.proposalId ? { proposalId: outbound.proposalId } : {}), ...(error ? { error: error.slice(0, 300) } : {}),
    },
  });
}

/** How a delivery ended: done (with what the service answered), failed (refused, or given up), or unknown (it may or
 * may not have happened; the user is asked to check). */
export function finishOutbound(world: World, id: string, outcome: { state: "done"; result?: unknown } | { state: "failed" | "unknown"; error: string }, now: number = world.now()): Outbound {
  return world.tx((db) => {
    const outbound = load(db, id);
    if (outbound.state !== "sending") throw new Error(`This change is ${outbound.state}, not being sent`);
    return end(world, db, outbound, outcome.state, outcome.state === "done" ? { result: outcome.result } : { error: outcome.error }, now);
  });
}

/** An idempotent delivery that could not reach the service: back in the queue for the next pass, until it has been
 * tried OUTBOUND_MAX_ATTEMPTS times. A change that is not idempotent cannot be retried: it is unknown. */
export function retryOutbound(world: World, id: string, error: string, now: number = world.now()): Outbound {
  return world.tx((db) => {
    const outbound = load(db, id);
    if (outbound.state !== "sending") throw new Error(`This change is ${outbound.state}, not being sent`);
    if (!outbound.idempotent) return end(world, db, outbound, "unknown", { error }, now);
    if (outbound.attempts >= OUTBOUND_MAX_ATTEMPTS) return end(world, db, outbound, "failed", { error }, now);
    db.prepare("UPDATE core_outbound SET state = 'queued', error = ?, updated_at = ? WHERE id = ?").run(error.slice(0, 500), iso(now), id);
    return load(db, id);
  });
}

/** The service wants the user's word before it makes this change: it waits, unsent, and the user is asked. Nothing
 * has happened yet, so it is no try of it. */
export function askOutbound(world: World, id: string, question: OutboundQuestion, now: number = world.now()): Outbound {
  return world.tx((db) => {
    const outbound = load(db, id);
    if (outbound.state !== "sending") throw new Error(`This change is ${outbound.state}, not being sent`);
    // Asked before, and asked again: an answer given to the one before is not one to this.
    const asked: OutboundQuestion = outbound.question ? { ...question, asked: (outbound.question.asked ?? 1) + 1 } : question;
    db.prepare("UPDATE core_outbound SET state = 'queued', attempts = attempts - 1, question = ?, answer = NULL, error = NULL, updated_at = ? WHERE id = ?").run(JSON.stringify(asked), iso(now), id);
    const event = recordDomainEvent(world, { kind: "outbound.asked", subject: `outbound:${id}`, now,
      payload: { outboundId: id, module: outbound.module, action: outbound.action, preview: outbound.preview } });
    const account = accountOf(outbound);
    createNotice(db, { eventSeq: event.seq, kind: "outbound", now, payload: {
      outboundId: id, module: outbound.module, action: outbound.action, state: "asking", preview: outbound.preview, question: asked,
      ...(account ? { account } : {}), ...(outbound.proposalId ? { proposalId: outbound.proposalId } : {}),
    } });
    return load(db, id);
  });
}

/** What the user answered, to the question they were shown (`asked`: which of this change's it is). A no ends the change
 * here: it was not made, and that is no news to whoever said it. */
export function answerOutbound(world: World, id: string, choice: string, asked = 1, now: number = world.now()): Outbound {
  return world.tx((db) => {
    const outbound = load(db, id);
    const chosen = outbound.question?.choices.find((one) => one.value === choice);
    if (outbound.state !== "queued" || outbound.answer !== null || !outbound.question || (outbound.question.asked ?? 1) !== asked) throw new OutboundAnswerError("gone", "This is no longer asked");
    if (!chosen) throw new OutboundAnswerError("invalid", "That is not one of the answers");
    settleNotices(db, { answered: id }, { now });
    db.prepare("UPDATE core_outbound SET answer = ?, updated_at = ? WHERE id = ?").run(choice, iso(now), id);
    if (chosen.refuses) return end(world, db, outbound, "failed", { error: REFUSED_BY_USER }, now, false);
    recordDomainEvent(world, { kind: "outbound.answered", subject: `outbound:${id}`, payload: { outboundId: id, module: outbound.module, action: outbound.action }, now });
    return load(db, id);
  });
}
/** It waits for the user's answer to what the service asked. */
export const asksUser = (outbound: Pick<Outbound, "state" | "question" | "answer">): boolean => outbound.state === "queued" && !!outbound.question && outbound.answer === null;
const REFUSED_BY_USER = "The user said no when they were asked";
/** An answer that was not taken: it is not being asked any more (answered elsewhere), or is not one of the answers. */
export class OutboundAnswerError extends Error {
  override readonly name = "OutboundAnswerError";
  readonly code: "gone" | "invalid";
  constructor(code: "gone" | "invalid", message: string) { super(message); this.code = code; }
}

/** Lets go of changes with what was recorded of them (account-clear.ts). One being sent now is let go of once it has
 * ended, which is why both of these are done again then. */
function letGo(world: World, which: string, ...args: string[]): void {
  world.tx((db) => {
    const ids = db.prepare(`SELECT id FROM core_outbound WHERE state <> 'sending' AND ${which}`).all(...args).map((row) => row.id as string);
    const list = JSON.stringify(ids);
    db.prepare("UPDATE core_outbound SET after_id = NULL WHERE after_id IN (SELECT value FROM json_each(?))").run(list);
    forgetEvents(world, { subjects: ids.map((id) => `outbound:${id}`) });
    db.prepare("DELETE FROM core_outbound WHERE id IN (SELECT value FROM json_each(?))").run(list);
  });
}
/** An account is gone: the changes made there through it, and those still to make. */
export const forgetOutbound = (world: World, account: string): void => letGo(world, "json_extract(payload, '$.account') = ?", account);

/** Zirma's AI may no longer use an account: what it was still to change there is not done, and what came of a proposal
 * that had to go (`deleteProposals`) goes with it, wherever it was for. What the user changes by hand goes on. */
const PROPOSED = "proposal_id IS NOT NULL AND (NOT EXISTS (SELECT 1 FROM core_proposals p WHERE p.id = proposal_id) OR (state = 'queued' AND json_extract(payload, '$.account') = ?))";
export const forgetProposedOutbound = (world: World, account: string): void => letGo(world, PROPOSED, account);

/** How many changes would not be made if Zirma's AI were shut out of an account now (`ai`), and if the account were
 * disconnected (`all`). `told`: the proposals that would go. */
export function outboundWaiting(world: World, account: string, told: readonly string[]): { ai: number; all: number } {
  const count = (also: string) => world.db.prepare(`SELECT count(*) AS n FROM core_outbound WHERE state = 'queued' AND (proposal_id IN (SELECT value FROM json_each(?1)) OR (json_extract(payload, '$.account') = ?2${also}))`)
    .get(JSON.stringify(told), account)!.n as number;
  return { ai: count(" AND proposal_id IS NOT NULL"), all: count("") };
}

/** For a home node that has just started: deliveries the last one was in the middle of. Idempotent ones go back in the
 * queue; the rest are unknown, and the user is told. Returns how many there were. */
export function interruptOutbound(world: World, now: number = world.now()): number {
  return world.tx((db) => {
    const rows = db.prepare("SELECT * FROM core_outbound WHERE state = 'sending'").all().map(toOutbound);
    for (const outbound of rows) {
      if (outbound.idempotent) db.prepare("UPDATE core_outbound SET state = 'queued', updated_at = ? WHERE id = ?").run(iso(now), outbound.id);
      else end(world, db, outbound, "unknown", { error: "Zirma stopped while sending this" }, now);
    }
    return rows.length;
  });
}
