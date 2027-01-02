/** A goal's workbenches and its two lists as this device shows them (docs/design/desk.md §17.7). Both are the home
 * node's: the workbenches with the goal (`GoalSummary.benches`), the lists read when it is open (`goal.items`). What was
 * done to them here that the home node has not written yet is stored on this device (`owed`): it shows at once, and is sent
 * in the order it was done (useBenches.ts). So what is done with no connection, or in a window closed before the answer,
 * is not lost and is not done twice: a workbench is made by the id it was given here. */
import { inOrder as namesInOrder, isOwn, MAIN_THREAD, sameItem, type BenchItem, type GoalBench, type GoalSummary, type GoalItems, type KeptItem } from "@zirma/module-goals/types";
import { readValue, writeValue } from "./deviceStore.ts";
import { THREAD_ITEM, chatItem, itemFrom } from "./middle.ts";

export type GoalBenches = Pick<GoalSummary, "id" | "folder" | "benches" | "library">;
/** A workbench as this device lists it. */
export type Bench = Pick<GoalBench, "id" | "name" | "archived" | "items">;
/** Which of a goal's lists: what it has from outside its folder, or what is at hand. */
export type ListOf = "kept" | "hand";

/** One thing done to a goal's workbenches or lists, as the operation that does it there (modules/goals benches.ts). */
export type Done =
  | { op: "goal.bench_make"; bench: string; name: string; items: BenchItem[] }
  | { op: "goal.bench_change"; bench: string; name?: string; archived?: boolean }
  | { op: "goal.bench_order"; benches: string[] }
  | { op: "goal.bench_hold"; bench: string; items: BenchItem[] }
  | ListDone;
/** Where among what the goal has: before one of them, or last in a group of its links; neither, last of those in none. */
interface Place { before?: BenchItem; group?: string }
type ListDone =
  | ({ op: "goal.list_add"; list: ListOf; items: BenchItem[] } & Place)
  | { op: "goal.list_take" | "goal.list_sort"; list: ListOf; items: BenchItem[] }
  | ({ op: "goal.link_place"; items: BenchItem[] } & Place)
  | { op: "goal.link_group_make"; name: string; at?: number; items: BenchItem[] }
  | { op: "goal.link_group_rename"; name: string; to: string }
  | { op: "goal.link_group_order"; names: string[] }
  | { op: "goal.link_group_remove"; name: string };
const ofList = (done: Done): done is ListDone => done.op.startsWith("goal.list_") || done.op.startsWith("goal.link_");

const key = (goal: string) => `zirma.benches.v1.${goal}`;

/** Whether something stored is an item as a list has it. */
function isEntry(value: unknown): value is BenchItem {
  const one = value as Partial<Record<string, unknown>> | null;
  return !!one && typeof one === "object" && typeof (one.kind === "page" ? one.page : one.kind === "web" ? one.url : one.kind === "chat" ? one.id : null) === "string";
}
/** Whether something stored as owed is a thing that can be done. */
function isDone(value: unknown): value is Done {
  const one = value as Partial<Record<string, unknown>> | null;
  if (!one || typeof one !== "object") return false;
  const named = typeof one.bench === "string", items = Array.isArray(one.items) && one.items.every(isEntry) && (one.before === undefined || isEntry(one.before));
  switch (one.op) {
    case "goal.bench_order": return Array.isArray(one.benches);
    case "goal.bench_make": return named && typeof one.name === "string" && items;
    case "goal.bench_change": return named;
    case "goal.bench_hold": return named && items;
    case "goal.list_add": case "goal.list_take": case "goal.list_sort": return items && (one.list === "kept" || one.list === "hand");
    case "goal.link_place": return items;
    case "goal.link_group_make": return typeof one.name === "string" && items;
    case "goal.link_group_rename": return typeof one.name === "string" && typeof one.to === "string";
    case "goal.link_group_order": return Array.isArray(one.names) && one.names.every((name) => typeof name === "string");
    case "goal.link_group_remove": return typeof one.name === "string";
    default: return false;
  }
}
type Pending = Done & { requestId?: string; library?: string };
type Owed = Pending & { requestId: string };
const action = ({ requestId: _request, library: _library, ...done }: Pending): Done => done;
const belongs = (one: { library?: string }, library?: string) => !library || !one.library || one.library === library;
const storeOwed = (goal: string, owed: Pending[]): void => writeValue(key(goal), { owed });

/** Upgrade v1 actions once before the first send, including actions queued by an earlier release. */
function owedOf(goal: string): Pending[] {
  const stored = readValue(key(goal)) as { owed?: unknown } | null;
  return Array.isArray(stored?.owed) ? stored.owed.filter(isDone) : [];
}
function ready(goal: string): Owed[] {
  let upgraded = false;
  const owed = owedOf(goal).map((one): Owed => {
    if (typeof one.requestId === "string" && one.requestId) return one as Owed;
    upgraded = true;
    return { ...one, requestId: crypto.randomUUID() };
  });
  if (upgraded) storeOwed(goal, owed);
  return owed;
}

/* ── What was done, over what the home node says ── */

const has = (list: readonly BenchItem[], entry: BenchItem) => list.some((one) => sameItem(one, entry));
const withMore = (list: readonly BenchItem[], items: readonly BenchItem[], before?: BenchItem): BenchItem[] => {
  const fresh = items.filter((entry) => !has(list, entry)), at = before ? list.findIndex((one) => sameItem(one, before)) : -1;
  return list.toSpliced(at === -1 ? list.length : at, 0, ...fresh);
};
const without = (list: readonly BenchItem[], items: readonly BenchItem[]): BenchItem[] => list.filter((one) => !has(items, one));
const withName = (groups: string[], name: string, at = groups.length): string[] => (groups.includes(name) ? groups : groups.toSpliced(at, 0, name));
/** What the goal has with these in their place, a group there is none of yet made by what goes in it. The ones of a group
 * need not stand together here: only the order among them is shown (modules/goals bench-page.ts `withRow` is the same on
 * the page). */
function withThese(lists: GoalItems, items: readonly BenchItem[], { before, group }: Place = {}): GoalItems {
  if (!items.length) return lists;
  const { kept, groups = [] } = lists;
  const at = before ? kept.findIndex((one) => sameItem(one, before) && (group === undefined || one.group === group)) : -1, home = at === -1 ? group : kept[at]!.group;
  const all = kept.toSpliced(at === -1 ? kept.length : at, 0, ...items.map((one): KeptItem => ({ ...one, group: home })));
  return { ...lists, kept: all, ...(home === undefined ? {} : { groups: withName(groups, home) }) };
}
/** The same with ones it has already, from where they were; what it has not is passed over. */
const withPlaced = (was: GoalItems, items: readonly BenchItem[], place: Place): GoalItems => items.reduce((lists, item) => {
  const mine = lists.kept.find((one) => sameItem(one, item));
  return !mine || (place.before && sameItem(mine, place.before)) ? lists : withThese({ ...lists, kept: lists.kept.filter((one) => one !== mine) }, [mine], place);
}, was);

/** The ones named in the order they are named, in the places they have there now; the rest stays where it is, as the home
 * node does it (modules/goals bench-page.ts `withItemsInOrder`). */
function inOrder<Item extends BenchItem>(list: readonly Item[], named: readonly BenchItem[]): Item[] {
  const wanted = named.flatMap((entry) => list.find((one) => sameItem(one, entry)) ?? []);
  let next = 0;
  return list.map((one) => (has(wanted, one) ? wanted[next++]! : one));
}

/** The workbenches after one thing was done. */
export function after(rows: readonly Bench[], done: Done): readonly Bench[] {
  switch (done.op) {
    case "goal.bench_make":
      return rows.some((row) => row.id === done.bench) ? rows : [...rows, { id: done.bench, name: done.name, archived: false, items: done.items }];
    case "goal.bench_change": {
      const { op: _op, bench, ...change } = done;
      return rows.map((row) => (row.id === bench ? { ...row, ...change } : row));
    }
    case "goal.bench_hold":
      return rows.map((row) => (row.id === done.bench ? { ...row, items: done.items } : row));
    case "goal.bench_order": {
      const turn = (id: string) => { const at = done.benches.indexOf(id); return at === -1 ? done.benches.length : at; };
      return [...rows].sort((a, b) => turn(a.id) - turn(b.id));
    }
    default:
      return rows;
  }
}
/** The goal's lists after one thing was done. What is put on a workbench or at hand is the goal's too; taken off the goal,
 * it is not at hand either. */
export function listsAfter(lists: GoalItems, done: Done, folder: string): GoalItems {
  const { kept, hand, groups = [] } = lists;
  const outside = (items: readonly BenchItem[] = []) => items.filter((entry) => !isOwn(entry, folder));
  /** More of what the goal has: what it has already is passed over. */
  const more = (items: readonly BenchItem[], place?: Place) => withThese(lists, outside(items).filter((one) => !has(kept, one)), place);
  switch (done.op) {
    case "goal.bench_make": case "goal.bench_hold":
      return more(done.items);
    case "goal.list_add":
      return done.list === "kept" ? more(done.items, done) : { ...more(done.items), hand: withMore(hand, done.items, done.before) };
    case "goal.list_take":
      return done.list === "kept" ? { ...lists, kept: without(kept, done.items), hand: without(hand, outside(done.items)) } : { ...lists, hand: without(hand, done.items) };
    case "goal.list_sort":
      return done.list === "kept" ? { ...lists, kept: inOrder(kept, done.items) } : { ...lists, hand: inOrder(hand, done.items) };
    case "goal.link_place":
      return withPlaced(lists, done.items, done);
    case "goal.link_group_make":
      return withPlaced({ ...lists, groups: withName(groups, done.name, done.at) }, done.items, { group: done.name });
    case "goal.link_group_rename":
      return { ...lists, kept: kept.map((one) => (one.group === done.name ? { ...one, group: done.to } : one)), groups: groups.map((one) => (one === done.name ? done.to : one)) };
    case "goal.link_group_order":
      return { ...lists, groups: namesInOrder(groups, done.names) };
    case "goal.link_group_remove":
      // What was in it is in none, after the others, as it stood among itself.
      return withThese({ ...lists, kept: kept.filter((one) => one.group !== done.name), groups: groups.filter((one) => one !== done.name) }, kept.filter((one) => one.group === done.name));
    default:
      return lists;
  }
}

/** What the home node has done and its answers may not say yet: that it did comes before the list does. */
interface Answer { done: Done; at: number; cursor?: number; library?: string }
const answered = new Map<string, Answer[]>();
const live = (one: Answer) => one.cursor !== undefined || Date.now() - one.at < ANSWERED_MS;
/** Compatibility only for older servers without a cursor. */
const ANSWERED_MS = 20_000;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rowsOf = (goal: GoalBenches): Bench[] => goal.benches.map(({ id, name, archived, items }) => ({ id, name, archived, items }));
/** What was done here that the home node's answers may not have yet, in the order it was done. */
const sinceIn = (goal: GoalBenches): Done[] => [
  ...(answered.get(goal.id) ?? []).filter((one) => live(one) && belongs(one, goal.library)).map((one) => one.done),
  ...owedOf(goal.id).filter((one) => belongs(one, goal.library)).map(action),
];

/** A goal's workbenches, archived ones too, in the user's order. */
export const benchesNow = (goal: GoalBenches): readonly Bench[] => sinceIn(goal).reduce(after, rowsOf(goal));
/** Its two lists, by what the home node said last; undefined while they are not read. */
export const listsNow = (goal: GoalBenches, read: GoalItems | undefined): GoalItems | undefined =>
  read && sinceIn(goal).reduce((lists, done) => listsAfter(lists, done, goal.folder), read);
/** What this device can say of a goal's lists while they cannot be read. */
export const NO_LISTS: GoalItems = { kept: [], hand: [] };

/** Done here: it shows at once, and is owed to the home node. */
export function doHere(target: string | Pick<GoalSummary, "id" | "library">, ...done: Done[]): void {
  const { id: goal, library } = typeof target === "string" ? { id: target, library: undefined } : target;
  const more = done.filter((one) => !("items" in one) || one.op === "goal.bench_make" || one.op === "goal.link_group_make" || one.items?.length);
  if (!more.length) return;
  storeOwed(goal, [...owedOf(goal), ...more.map((one) => ({ ...one, library, requestId: crypto.randomUUID() }))]);
  tellAll();
}
/** A list with one of its items put before or after another. */
export function movedBeside(list: readonly string[], item: string, beside: string, edge: "before" | "after"): string[] {
  if (item === beside) return [...list];
  const rest = list.filter((one) => one !== item), at = rest.indexOf(beside);
  return at === -1 ? [...list] : rest.toSpliced(at + (edge === "after" ? 1 : 0), 0, item);
}
/* ── The main thread, by its name here ── */

/** An item as the goal names it: the conversation its main thread is by now (`thread`) is `talk:main`. */
export const asMain = (thread: string | null) => (item: string): string => (thread !== null && item === chatItem(thread) ? THREAD_ITEM : item);

/** The workbenches as the middle names their items: a chat item that is the main thread by now is the main thread's. */
export const withMain = (rows: readonly Bench[], thread: string | null): readonly Bench[] => {
  if (thread === null) return rows;
  const main = asMain(thread), named = (entry: BenchItem): BenchItem => (main(itemFrom(entry)) === itemFrom(entry) ? entry : { kind: "chat", id: MAIN_THREAD });
  return rows.map((row) => (row.items.some((entry) => named(entry) !== entry) ? { ...row, items: row.items.map(named) } : row));
};

/* ── What is owed ── */

const LISTS = "lists", ORDER = "order";
/** What a thing owed is about: a workbench, by its id, the goal's two lists, or the order of its workbenches. */
export const aboutOf = (done: Done): string => ("bench" in done ? done.bench : ofList(done) ? LISTS : ORDER);
/** The next thing to tell the home node; null when there is none. What was done to one of `stuck` waits, and the order of
 * the workbenches for all of them: one not made yet has no place in it. */
export function nextOwed(goal: string, stuck: ReadonlySet<string> = new Set(), library?: string): Owed | null {
  const waits = (about: string) => stuck.has(about) || (about === ORDER && [...stuck].some((one) => one !== LISTS));
  return ready(goal).find((one) => belongs(one, library) && !waits(aboutOf(one))) ?? null;
}
/** A workbench taken away at the home node: what this device was told of it a moment ago does not show it again. */
export function letBenchGo(goal: string, bench: string): void {
  const waiting = answered.get(goal);
  if (waiting) answered.set(goal, waiting.filter((one) => !("bench" in one.done) || one.done.bench !== bench));
  tellAll();
}
/** Settles once the home node has done all that was done here, or after a while in any case. */
export function whenSent(goal: string, wait = 5000): Promise<void> {
  return new Promise((resolve) => {
    if (!nextOwed(goal)) { resolve(); return; }
    const end = () => { off(); clearTimeout(timer); resolve(); };
    const off = onBooks(() => { if (!nextOwed(goal)) end(); });
    const timer = setTimeout(end, wait);
  });
}
/** It is done there (`done`), or never will be: no longer owed. */
export function settle(goal: string, one: Owed, done: boolean, cursor?: number): void {
  const owed = owedOf(goal), at = owed.findIndex((was) => was.requestId === one.requestId);
  if (at === -1) return;
  storeOwed(goal, owed.toSpliced(at, 1));
  if (done) answered.set(goal, [...(answered.get(goal) ?? []).filter(live), { done: action(one), at: Date.now(), cursor, library: one.library }]);
  tellAll();
}

/** Retire only writes covered by this particular read. A later edit on another device may already have
 * superseded the answer. For older servers, match the whole batch against the returned values. */
function letGo(goal: GoalBenches, cursor: number | undefined, about: (done: Done) => boolean, said: (done: Done[]) => boolean): void {
  const waiting = answered.get(goal.id);
  if (!waiting?.length) return;
  const covered = (one: Answer) => belongs(one, goal.library) && about(one.done);
  const legacy = waiting.filter((one) => covered(one) && one.cursor === undefined);
  const matched = legacy.length > 0 && said(legacy.map((one) => one.done));
  const left = waiting.filter((one) => !covered(one) || (one.cursor === undefined ? !matched : cursor === undefined || cursor < one.cursor));
  if (left.length === waiting.length) return;
  if (left.length) answered.set(goal.id, left); else answered.delete(goal.id);
  tellAll();
}
const plain = (rows: readonly Bench[]) => rows.map((row) => ({ ...row, items: row.items.map(itemFrom) }));
/** The home node's list of a goal's workbenches came. */
export function listed(goal: GoalBenches, cursor?: number): void {
  const rows = rowsOf(goal);
  letGo(goal, cursor, (done) => !ofList(done), (done) => same(plain(done.reduce(after, rows)), plain(rows)));
}
/** Its two lists came. */
export function listsRead(goal: GoalBenches, lists: GoalItems, cursor?: number): void {
  const names = (one: GoalItems) => [one.kept.map(itemFrom), one.hand.map(itemFrom)];
  letGo(goal, cursor, ofList, (done) => same(names(done.reduce((was, one) => listsAfter(was, one, goal.folder), lists)), names(lists)));
}

let version = 0;
const listeners = new Set<() => void>();
function tellAll(): void { version += 1; for (const listener of listeners) listener(); }
export const booksVersion = (): number => version;
export function onBooks(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
