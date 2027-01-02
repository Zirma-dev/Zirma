/** A device's command (a click, a typed edit) runs at most once per request
 * id. A retried request gets the original result back; reusing an id for a
 * different command is refused. The record commits with the change itself.
 */
import { createHash } from "node:crypto";
import { iso, REQUEST_ID } from "./ids.ts";
import type { World } from "./world.ts";

export class CommandConflictError extends Error {
  override name = "CommandConflictError";
  constructor() { super("This request id was already used for a different command"); }
}

const hashOf = (command: string, input: unknown) => createHash("sha256").update(JSON.stringify({ command, input: input ?? null })).digest("hex");

/** What this request id already did, or null when it has not run. For a command that has slow work to do before its
 * change (a transaction cannot wait): it asks first, so a retry does not do that work again. */
export function commandReplay<T>(world: World, request: { requestId: string; command: string; input: unknown }): { result: T } | null {
  if (!REQUEST_ID.test(request.requestId)) throw new Error("Invalid request id");
  const existing = world.db.prepare("SELECT request_hash, result FROM core_commands WHERE request_id = ?").get(request.requestId);
  if (!existing) return null;
  if (existing.request_hash !== hashOf(request.command, request.input)) throw new CommandConflictError();
  return { result: JSON.parse(existing.result as string) as T };
}

export function runCommand<T>(
  world: World,
  request: { requestId: string; command: string; input: unknown; now?: number },
  action: () => T,
): { result: T; replayed: boolean } {
  if (!REQUEST_ID.test(request.requestId)) throw new Error("Invalid request id");
  const hash = hashOf(request.command, request.input);
  return world.tx((db) => {
    const existing = db.prepare("SELECT request_hash, result FROM core_commands WHERE request_id = ?").get(request.requestId);
    if (existing) {
      if (existing.request_hash !== hash) throw new CommandConflictError();
      return { result: JSON.parse(existing.result as string) as T, replayed: true };
    }
    const result = action();
    db.prepare("INSERT INTO core_commands (request_id, request_hash, command, at, result) VALUES (?, ?, ?, ?, ?)")
      .run(request.requestId, hash, request.command, iso(request.now ?? world.now()), JSON.stringify(result ?? null));
    return { result, replayed: false };
  });
}

const ID = /^[A-Za-z0-9_-]{12}$/, TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/, CODE = /^[a-z_]{1,30}$/;
/** Where an answer names a change, a run or a conversation, and where it says how one stands. */
const NAMES = new Set(["queued", "runId", "conversationId", "proposalId", "outboundId"]), STANDS = new Set(["state", "status"]);

/** An answer without its words: what it is about, how that stands, numbers and times. */
function bare(value: unknown, known: ReadonlySet<string>, key = ""): unknown {
  if (typeof value === "string") return known.has(value) || TIME.test(value) || (NAMES.has(key) && ID.test(value)) || (STANDS.has(key) && CODE.test(value)) ? value : "";
  if (Array.isArray(value)) return value.map((one) => bare(one, known, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([name]) => /^\w{1,40}$/.test(name)).map(([name, one]) => [name, bare(one, known, name)]));
  return value;
}
function says(value: unknown, which: (text: string) => boolean): boolean {
  if (typeof value === "string") return which(value);
  return !!value && typeof value === "object" && Object.values(value).some((one) => says(one, which));
}

/** What these things (`todo:<id>`, `proposal:<id>`, …) were, and what came from this account, may not be kept any more
 * (account-clear.ts, events.ts `forgetEvents`): the answers that name one lose their words. That the command was carried
 * out is still known, so a device asking again does not do it twice; the answers about anything else stay whole. */
export function forgetAnswers(world: World, { subjects = [], account }: { subjects?: readonly string[]; account?: string }): void {
  const ids = new Set<string>(), named = new Map<string, Set<string>>();
  for (const subject of subjects) {
    const cut = subject.indexOf(":"), id = subject.slice(cut + 1);
    if (ID.test(id)) ids.add(id);
    // A page's id is its name: only its own module's answers mean the page by it.
    else named.set(subject.slice(0, cut), (named.get(subject.slice(0, cut)) ?? new Set<string>()).add(id));
  }
  if (!ids.size && !named.size && !account) return;
  world.tx((db) => {
    const write = db.prepare("UPDATE core_commands SET result = ? WHERE request_id = ?");
    for (const row of db.prepare("SELECT request_id, command, result FROM core_commands").all()) {
      const result = JSON.parse(row.result as string) as unknown, pages = named.get((row.command as string).split(".")[0]);
      if (says(result, (text) => ids.has(text) || !!pages?.has(text) || (!!account && text.toLowerCase().includes(account.toLowerCase())))) write.run(JSON.stringify(bare(result, ids)), row.request_id as string);
    }
  });
}

/** Reserve a steer before the asynchronous handoff. An unanswered reservation survives a restart:
 * it may have reached the engine, so it must never be handed over a second time. */
export function reserveSteer(world: World, requestId: string, runId: string, text: string) {
  const receipt = runCommand<boolean | null>(world, { requestId, command: "run.steer", input: { runId, text } }, () => null);
  if (receipt.replayed) return { replayed: true as const, delivered: receipt.result };
  return {
    replayed: false as const,
    /** Complete in the same transaction as the user's event. */
    finish(delivered: boolean) {
      world.db.prepare("UPDATE core_commands SET result = ? WHERE request_id = ?").run(JSON.stringify(delivered), requestId);
    },
  };
}

/** For whoever must know that a command was carried out, whatever it recorded (a command may change what a page
 * shows and record no event): calls `listener` after each commit in which commands ran, with their names. A command
 * answered from its record (a replay) ran before and is not told again. Returns an unsubscribe function. */
export function onCommands(world: World, listener: (commands: ReadonlySet<string>) => void): () => void {
  const top = () => (world.db.prepare("SELECT COALESCE(MAX(rowid), 0) AS top FROM core_commands").get()!.top as number);
  let seen = top();
  return world.onCommit(() => {
    const now = top();
    // Old records are cleared away now and then (upkeep.ts); an emptied table starts counting again.
    if (now < seen) seen = 0;
    if (now === seen) return;
    const rows = world.db.prepare("SELECT DISTINCT command FROM core_commands WHERE rowid > ?").all(seen);
    seen = now;
    listener(new Set(rows.map((row) => row.command as string)));
  });
}
