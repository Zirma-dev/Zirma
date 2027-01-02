/** What goes from the todo list once an account is disconnected (module-kit `forget`, docs/design/google-mcp.md §9):
 * the todos made of its calendar, by themselves, and of those Zirma wrote after reading it the ones the user does not
 * keep. Nothing is recorded of them but that some went: their titles are what may not stay. */
import { dropParts, forgetEvents, forgetReminders, recordDomainEvent, saidBefore, writtenSince, type CoreEvent, type Work, type World, type Written } from "@zirma/module-kit";
import { listTodos, type Todo } from "./domain.ts";

const every = (world: World) => listTodos(world, { includeDone: true, includeArchived: true });
const refOf = (todo: Pick<Todo, "id">) => `todo:${todo.id}`;

function remove(world: World, todos: readonly Todo[]): void {
  for (const todo of todos) {
    world.db.prepare("DELETE FROM todo_items WHERE id = ?").run(todo.id);
    dropParts(world, refOf(todo));
  }
}
/** What was recorded of these, and the reminders of any that went. */
function forgetThese(world: World, todos: readonly Todo[]): void {
  if (!todos.length) return;
  forgetEvents(world, { subjects: todos.map(refOf) });
  forgetReminders(world, "todo", new Set(every(world).map((todo) => todo.id)));
  recordDomainEvent(world, { kind: "todo.forgotten", subject: "todo", payload: { count: todos.length } });
}

/** A todo that still has its event's name goes with the account. One the user named themselves, or took from a mail, is
 * theirs: it only stops saying where it came from. */
export function forgetCalendarTodos(world: World, account: string): void {
  world.tx((db) => {
    const calendar = `calendar:${account}:`, mail = `mail:${account.toLowerCase()}:`;
    const from = (ref: string) => ref.startsWith(calendar) || ref.startsWith(mail) || /^mail:[^:]*$/.test(ref);
    const rows = db.prepare("SELECT ref, json_extract(seen, '$.title') AS title FROM todo_sources").all().filter((row) => from(row.ref as string));
    const named = new Map(rows.map((row) => [row.ref as string, row.title as string | null]));
    const its = every(world).filter((todo) => todo.source && from(todo.source.ref));
    const own = ({ title, suggested, source }: Todo) => !suggested && (!source!.ref.startsWith(calendar) || title !== (named.get(source!.ref) ?? title));
    remove(world, its.filter((todo) => !own(todo)));
    for (const { source: _source, ...todo } of its.filter(own)) db.prepare("UPDATE todo_items SET payload = ? WHERE id = ?").run(JSON.stringify(todo), todo.id);
    for (const ref of named.keys()) db.prepare("DELETE FROM todo_sources WHERE ref = ?").run(ref);
    forgetThese(world, its);
  });
}

const writtenIn = (world: World, { events }: Work): Todo[] => {
  const added = new Set(events.filter(({ kind }) => kind === "todo.added" || kind === "todo.suggested").map((event) => event.subject));
  return every(world).filter((todo) => added.has(refOf(todo)) && todo.source?.kind !== "calendar");
};
/** What a todo says that Zirma may have written. */
const WORDS = ["title", "url", "waitingOn"] as const;
type Changes = Partial<Record<string, [unknown, unknown]>>;
const changesOf = ({ kind, payload }: CoreEvent): Changes => (kind === "todo.updated" ? payload.changes as Changes | undefined ?? {} : {});
const worded = (event: CoreEvent) => WORDS.some((field) => changesOf(event)[field]);
/** The user's own that Zirma gave other words. */
function rewordedIn(world: World, work: Work): Todo[] {
  const added = new Set(writtenIn(world, work).map((todo) => todo.id)), changed = new Set(work.events.filter(worded).map((event) => event.subject));
  return every(world).filter((todo) => changed.has(refOf(todo)) && !added.has(todo.id));
}
export const wroteTodos = (world: World, work: Work): Written[] => [...writtenIn(world, work), ...rewordedIn(world, work)].map((todo) => ({ ref: refOf(todo), title: todo.title }));

/** Its words as they were, and nothing of the others in the log; as it is when the user has given it others since. */
function putBack(world: World, work: Work, todo: Todo): void {
  const its = work.events.filter((event) => event.subject === refOf(todo));
  const was = WORDS.map((field) => [field, saidBefore(its.flatMap((event) => { const change = changesOf(event)[field]; return change ? [change] : []; }), todo[field])] as const);
  if (was.some(([, said]) => said === null)) return;
  const before = { ...todo };
  for (const [field, said] of was) if (said) before[field] = said; else delete (before as Partial<Todo>)[field];
  world.db.prepare("UPDATE todo_items SET payload = ? WHERE id = ?").run(JSON.stringify(before), todo.id);
  forgetEvents(world, { seqs: its.map((event) => event.seq) });
  recordDomainEvent(world, { kind: "todo.forgotten", subject: "todo", payload: { count: 1 } });
}

export function takeTodos(world: World, work: Work, refs: ReadonlySet<string>): void {
  world.tx((db) => {
    for (const todo of rewordedIn(world, work)) if (refs.has(refOf(todo))) putBack(world, work, todo);
    // With an event of Zirma's own calendar its todo goes, which is named by it. One the user has given words since stays.
    const going = [...writtenIn(world, work).filter((todo) => refs.has(refOf(todo)) && !writtenSince(world, work, refOf(todo), worded)), ...every(world).filter(({ source }) => source && refs.has(source.ref.replace(":repeat:", ":")))];
    remove(world, going);
    for (const todo of going) if (todo.source) db.prepare("DELETE FROM todo_sources WHERE ref = ?").run(todo.source.ref);
    forgetThese(world, going);
  });
}
