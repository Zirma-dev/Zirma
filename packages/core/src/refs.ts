/** Which of a module's things a conversation is about (docs/design/notes-agent.md §3.10 #1). A thing is named
 * `<module>:<its id>`, as in `note:Course/Lecture 17`. A conversation is about it when it was asked with the thing
 * open (`asked`), brought the thing in (`cited`), or wrote it (`wrote`). Many to many: a page has several
 * conversations, and a conversation can be about several pages. The core records `asked` and `cited` when a message
 * arrives, from its ViewContext; a module records `wrote`, and moves its things' refs when they are renamed, through
 * module-kit. A thing's conversations are read here, never by querying a run's JSON. */
import type { DatabaseSync } from "node:sqlite";
import { followThings, ownWords, wordsIn } from "./account-things.ts";
import { actingRun } from "./context.ts";
import { iso } from "./ids.ts";
import type { World } from "./world.ts";
import { REF_HOWS, type RefHow, type ThingConversation, type ViewContext } from "@zirma/protocol";

const MODULE = /^[a-z][a-z0-9_-]{0,63}$/;
const MAX_ID = 1000;

/** `<module>:<id>`, checked: a module's name and an id of 1 to 1,000 characters. */
export function refOf(module: string, id: string): string {
  if (!MODULE.test(module) || !id || id.length > MAX_ID) throw new Error("Invalid ref");
  return `${module}:${id}`;
}

/** The module a page belongs to, from its view key (`note.list` → `note`). */
const moduleOfView = (view: string): string | null => {
  const module = view.slice(0, view.indexOf("."));
  return MODULE.test(module) ? module : null;
};
/** The module whose things a context's ids name: the one it says (`things`, a page showing another module's things),
 * else its view's. */
const moduleOfThings = (context: ViewContext): string | null => (context.things && MODULE.test(context.things) ? context.things : moduleOfView(context.view));

/** The name a saved link goes by where only its address is known (a message's `links`): the links module records a link's
 * changes under it too. */
export const addressRef = (url: string): string => `link-at:${url}`.slice(0, MAX_ID);

/** Everything whose words a message's context carries, by ref: what is open and what is beside it, what was picked, the
 * pages and links brought along. Of what holds the open thing (`containerId`) it has the name alone: the module tells of it
 * in the run's instructions. And what a page has of other things is carried only as words picked on it. */
export function thingsIn(context: ViewContext | null): string[] {
  if (!context) return [];
  const module = moduleOfThings(context), words = context.selection?.text ? wordsIn : ownWords;
  const ids = [context.open?.id, context.open?.beside, context.selection?.id, ...(context.scope?.pages ?? [])].filter((id) => id !== undefined);
  return [...ids.flatMap((id) => [id, ...(module ? words(`${module}:${id}`) : [])]), ...(context.links ?? []).map((link) => addressRef(link.url))];
}

function put(db: DatabaseSync, conversationId: string, ref: string, how: RefHow, now: number): void {
  db.prepare(`INSERT INTO core_conversation_refs (conversation_id, ref, how, at) VALUES (?, ?, ?, ?)
    ON CONFLICT (conversation_id, ref, how) DO UPDATE SET at = excluded.at`).run(conversationId, ref, how, iso(now));
}

/** A message arrived in a conversation: the pages it brought in were cited, and the thing open on its page was asked
 * about, if the conversation began there. A conversation is asked about one thing only, the first it was asked on:
 * gone on with on another page, it is still that first page's (notes-agent.md §3.10 #1). Called inside the
 * transaction that records the run. */
export function recordAskedRefs(db: DatabaseSync, conversationId: string, context: ViewContext | null, now: number): void {
  if (!context) return;
  const module = moduleOfThings(context);
  if (!module) return;
  if (context.open) {
    const ref = refOf(module, context.open.id);
    const began = db.prepare("SELECT ref FROM core_conversation_refs WHERE conversation_id = ? AND how = 'asked' LIMIT 1").get(conversationId);
    if (!began || began.ref === ref) put(db, conversationId, ref, "asked", now);
  }
  for (const page of context.scope?.pages ?? []) put(db, conversationId, refOf(module, page), "cited", now);
}

/** A module's own way of being about a thing: it wrote it (notes-agent.md §3.10 #4). */
export function recordRef(world: World, input: { conversationId: string; module: string; id: string; how: RefHow; now?: number }): void {
  if (!REF_HOWS.includes(input.how)) throw new Error("Invalid ref");
  const ref = refOf(input.module, input.id);
  world.tx((db) => put(db, input.conversationId, ref, input.how, input.now ?? world.now()));
}

/** The turn acting now, while one of its tools is called: its run, its conversation, whether that conversation is
 * one of the user's or a job's own, archived from the start (module-host.ts `startJob`), and the view it was asked
 * from with the thing open there, what holds it, the cursor in it and the web pages in sight (`ViewContext.view`, `open.id`,
 * `open.containerId`, `open.at`, `panes`). Null outside a run. A module reads it to say which
 * conversation wrote something (notes-agent.md §3.10 #4), and which page "this page" is (§3.6 #3). */
export function actingTurn(world: World): { runId: string; conversationId: string; archived: boolean; view: string | null; open: string | null; containerId?: string; at: string | null; panes: NonNullable<ViewContext["panes"]> } | null {
  const runId = actingRun();
  if (!runId) return null;
  const row = world.db.prepare(`SELECT r.conversation_id, c.archived_at, json_extract(r.context, '$.view') AS view, json_extract(r.context, '$.open.id') AS open, json_extract(r.context, '$.open.containerId') AS container_id,
      json_extract(r.context, '$.open.at') AS at, json_extract(r.context, '$.panes') AS panes
    FROM core_runs r JOIN core_conversations c ON c.id = r.conversation_id WHERE r.id = ?`).get(runId);
  return row ? {
    runId, conversationId: row.conversation_id as string, archived: row.archived_at !== null,
    ...(row.container_id ? { containerId: row.container_id as string } : {}),
    view: (row.view as string | null) ?? null, open: (row.open as string | null) ?? null, at: (row.at as string | null) ?? null,
    panes: row.panes ? JSON.parse(row.panes as string) as NonNullable<ViewContext["panes"]> : {},
  } : null;
}

/** A module's thing was renamed or moved: its refs follow, and with `under`, those of the things below it (ids
 * `<from>/…`). A conversation about both the old and the new name keeps one of each. Running it twice changes
 * nothing. SQLite counts the prefix it compares: JavaScript's `length` counts an emoji as two characters, `substr` as
 * one. */
export function followRefs(world: World, module: string, move: { from: string; to: string; under: boolean }): void {
  const from = refOf(module, move.from), to = refOf(module, move.to);
  if (from === to) return;
  const prefix = `${from}/`;
  world.tx((db) => {
    followThings(db, from, to, move.under ? prefix : null);
    const rows = db.prepare(`SELECT conversation_id, ref, how, at FROM core_conversation_refs
      WHERE ref = ? OR (? AND substr(ref, 1, length(?)) = ?)`).all(from, move.under ? 1 : 0, prefix, prefix);
    const remove = db.prepare("DELETE FROM core_conversation_refs WHERE conversation_id = ? AND ref = ? AND how = ?");
    const keep = db.prepare(`INSERT INTO core_conversation_refs (conversation_id, ref, how, at) VALUES (?, ?, ?, ?)
      ON CONFLICT (conversation_id, ref, how) DO UPDATE SET at = max(at, excluded.at)`);
    for (const row of rows) {
      const ref = row.ref as string, moved = ref === from ? to : `${to}/${ref.slice(prefix.length)}`;
      if (moved.length > MAX_ID + 65) continue;
      remove.run(row.conversation_id as string, ref, row.how as string);
      keep.run(row.conversation_id as string, moved, row.how as string, row.at as string);
    }
  });
}

const RANK: Record<RefHow, number> = { wrote: 0, asked: 1, cited: 2 };

/** What held the thing a conversation (`c`) first said it was asked with, as SQL. */
const BEGAN_IN = `(SELECT json_extract(began.context, '$.open.containerId') FROM core_runs began
  WHERE began.conversation_id = c.id AND json_extract(began.context, '$.open.id') IS NOT NULL ORDER BY began.created_at, began.rowid LIMIT 1)`;
/** What a conversation was begun in (`open.containerId`: a goal), wherever it is gone on with; null when it does not say. */
export const containerOf = (world: World, conversationId: string): string | null =>
  (world.db.prepare(`SELECT ${BEGAN_IN} AS container FROM core_conversations c WHERE c.id = ?`).get(conversationId)?.container as string | null | undefined) ?? null;

/** A thing's conversations, the most recent first: every way they are about it, or only the ways in `hows` (the
 * page's own list is those `asked` there, the ones that began on it). `containers`: only those begun
 * in one of these (`open.containerId`: a goal), or that do not say in what. `by: "asked"`: in the order they were last
 * asked there, whatever was said in them from anywhere else since. Archived conversations and development sessions are
 * left out. */
export function conversationsAbout(world: World, module: string, id: string, options: { limit?: number; hows?: readonly RefHow[]; containers?: readonly string[]; by?: "asked" } = {}): ThingConversation[] {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const hows = (options.hows ?? REF_HOWS).filter((how) => REF_HOWS.includes(how));
  if (!hows.length) return [];
  const rows = world.db.prepare(`SELECT c.id, c.title, c.updated_at, group_concat(r.how) AS hows
    FROM core_conversation_refs r JOIN core_conversations c ON c.id = r.conversation_id
    WHERE r.ref = ? AND r.how IN (${hows.map(() => "?").join(", ")}) AND c.archived_at IS NULL AND c.project_id IS NULL
      ${options.containers ? `AND COALESCE(${BEGAN_IN}, '') IN (SELECT value FROM json_each(?))` : ""}
    GROUP BY c.id ORDER BY ${options.by === "asked" ? "max(r.at) DESC, " : ""}c.updated_at DESC, c.rowid DESC LIMIT ?`).all(refOf(module, id), ...hows, ...(options.containers ? [JSON.stringify(["", ...options.containers])] : []), limit);
  return rows.map((row) => ({
    id: row.id as string, title: row.title as string, updatedAt: row.updated_at as string,
    how: (String(row.hows).split(",") as RefHow[]).sort((a, b) => RANK[a] - RANK[b])[0],
  }));
}
