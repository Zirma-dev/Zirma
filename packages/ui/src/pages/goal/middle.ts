/** What is in the middle of an open goal (docs/design/desk.md §17.4): nothing, which is its overview; one item, which
 * fills it; or two side by side, one of them in use. An item is a page of the notes, by its id; a web page, by the
 * address it was opened at (where it has been browsed to since is in `web`, so the address stays the same while one
 * browses); or a conversation, `talk:` and its id, of which the goal's main thread is `talk:main`. Any two go together.
 *
 * One rule says where an item goes: pressed, it fills the middle, and what was there gives way (`filled`); let go at a
 * side, or put beside, it makes two (`placed`), or takes the place of one of two (`replaced`). And:
 * - A question about a page opens its answer beside it. What stood there gives way, and is back once the conversation is
 *   closed (`asked`, `closed`).
 * - ‹ › go back to the view before, and forward again (`back`, `forward`): remembered while the goal is open, not stored.
 *
 * - A blank page of the browser (`BLANK_WEB`) is a place to type an address, not yet an item: it is in no list, is no
 *   part of two side by side, is not stored, and is no view to go back to. What is typed there takes its place (`wentTo`).
 * - A conversation nothing has been said in yet (`NEW_CHAT`) is no more an item than that, but it has an address and is
 *   stored, so that the question typed there is not the main thread's. It is then the conversation that began (`asked`).
 *
 * A workbench is only a name for two items side by side (§17.4): one is open whenever its two are what is out
 * (`benchOut`), however they came to be. `last` is "Last time": the last two side by side, else the last item open.
 *
 * Every change is a function from one state to the next; nothing here draws. Which item is in use is also the page's
 * address (modules.ts `itemAddress`), so Zirma is told about that one. Stored on this device: it changes many times a day,
 * and is no part of the goal's own pages. */
import { rowUrl, sameItem, type BenchItem } from "@zirma/module-goals/types";
import { isChat, isWeb, THREAD_ITEM, chatOf, chatItem } from "../../modules.ts";
import type { NotePlace } from "../note/place.ts";
import { readValue, writeValue } from "./deviceStore.ts";

export { isChat, isWeb, THREAD_ITEM, chatOf, chatItem };

/** One of the two in the middle. Its key stays while it is there, whatever it shows and whichever side it is on: going to
 * another page inside it draws nothing anew. */
export interface Sheet { key: number; page: string }
/** Which of the two. The only one out is the left one. */
export type Half = "left" | "right";
/** Two items, the left one first, or one. */
export type Pair = readonly [string, string | null];
/** What the middle shows, for ‹ ›. */
export interface View { left: string | null; right: string | null; use: Half }

export interface MiddleState {
  /** The left one, and the only one when one is out; null on the overview. */
  left: Sheet | null;
  right: Sheet | null;
  /** Which of the two is in use: the ask bar is at its foot, and the address names it. */
  use: Half;
  last: Pair | null;
  /** Where each web page has been browsed to since it was opened, and that page's title. Absent: where it was. */
  web?: Readonly<Record<string, Browsed>>;
  chat?: Readonly<ChatAsked>;
  /** The views before this one, oldest first, and the ones gone back from: ‹ › (not stored). */
  past: readonly View[];
  ahead: readonly View[];
}
interface Browsed { url: string; title: string }
/** The conversation last asked for about an item here: a question about that item goes on with it (`goesOnAt`).
 * `gave`: what gave way for it, while it is out beside that item. */
interface ChatAsked { id: string; about: string; gave?: string }

/** Where no more web pages than this were browsed to is remembered: the oldest goes when another comes. */
export const BROWSED_MAX = 8;
/** No more views than this to go back to. */
const PAST_MAX = 30;
export const EMPTY: MiddleState = { left: null, right: null, use: "left", last: null, past: [], ahead: [] };

let keys = 0;
const sheet = (page: string): Sheet => ({ key: ++keys, page });
/** A blank page of the browser: what the middle holds until an address is typed there. */
export const BLANK_WEB = "web:";
/** A conversation of the goal's nothing has been said in yet. */
export const NEW_CHAT = chatItem("new");
/** Not yet an item: what is typed there makes it one. */
const isBlank = (item: string): boolean => item === BLANK_WEB || item === NEW_CHAT;
/** A page of the notes: neither a web page nor a conversation. */
export const isPage = (item: string): boolean => !isWeb(item) && !isChat(item) && item !== BLANK_WEB;
const otherHalf = (half: Half): Half => (half === "left" ? "right" : "left");
const both = (middle: MiddleState) => !!middle.left && !!middle.right;

/** The item in use; null on the overview. */
export const inUse = (middle: MiddleState): string | null => middle[middle.use]?.page ?? null;
/** What the address says is in use: a blank page is nothing yet, so it says the overview. */
export const namedOf = (middle: MiddleState): string | null => { const used = inUse(middle); return used === BLANK_WEB ? null : used; };
/** The other of the two, when two are out. */
export const besideOf = (middle: MiddleState): string | null => (both(middle) ? middle[otherHalf(middle.use)]!.page : null);
/** Where an item is in the middle, if it is there. */
export const halfOf = (middle: MiddleState, item: string): Half | null => (middle.left?.page === item ? "left" : middle.right?.page === item ? "right" : null);
/** The half the sheet `key` is. */
const halfAt = (middle: MiddleState, key: number): Half | null => (middle.left?.key === key ? "left" : middle.right?.key === key ? "right" : null);
const viewOf = (middle: MiddleState): View => ({ left: middle.left?.page ?? null, right: middle.right?.page ?? null, use: middle.use });
/** The same as a view to go back to: one with something blank in it is none. */
const seenOf = (middle: MiddleState): View[] => ([middle.left, middle.right].some((one) => one && isBlank(one.page)) ? [] : [viewOf(middle)]);
/** Whether both show the same, whichever of the two is in use. */
export const sameView = (a: MiddleState, b: MiddleState): boolean => a.left?.page === b.left?.page && a.right?.page === b.right?.page;

/** The conversation out beside what it was asked about: a question, not one of two items put side by side (§17.4). */
export const isAnswer = (middle: MiddleState, item: string): boolean => both(middle) && !!middle.chat && chatOf(item) === middle.chat.id;
/** The two put side by side, left then right: an answer counts as what gave way for it, or as nothing; what is blank as
 * nothing. */
function putOf(middle: MiddleState): (string | null)[] {
  return [middle.left, middle.right].map((one) => (!one ? null : isAnswer(middle, one.page) ? middle.chat!.gave ?? null : isBlank(one.page) ? null : one.page));
}
/** The two put side by side; null while there are not two. */
export function pairOf(middle: MiddleState): readonly [string, string] | null {
  const [left, right] = putOf(middle);
  return left && right ? [left, right] : null;
}

/** The middle as its rules have it after any change: one alone is the left one; nothing is there twice; the one in
 * use is one that is there. Another conversation of the goal's being out, the one asked for is forgotten.
 * And what is out is "Last time" from now on, unless it is one alone after two; the main thread alone is none, as its row is
 * always in the side. */
function settled(middle: MiddleState): MiddleState {
  let { left, right, use, last } = middle;
  if (!left && right) [left, right, use] = [right, null, "left"];
  if (left && left.page === right?.page) right = null;
  if (!right) use = "left";
  const { chat: asked, ...rest } = middle;
  const chats = [left, right].flatMap((one) => (one && one.page !== THREAD_ITEM && chatOf(one.page)) || []);
  let chat = asked && (!chats.length || chats.includes(asked.id)) ? asked : undefined;
  if (chat?.gave && !(right && chats.length)) chat = { id: chat.id, about: chat.about };
  const next: MiddleState = { ...rest, left, right, use, ...(chat ? { chat } : {}) };
  const pair = pairOf(next), one = putOf(next).find((put) => put !== null);
  if (pair) last = pair;
  else if (one && one !== THREAD_ITEM && !last?.[1]) last = [one, null];
  return { ...next, last: last && middle.last && last[0] === middle.last[0] && last[1] === middle.last[1] ? middle.last : last };
}

/** The middle with these in it. An item already out keeps its sheet, whichever half it is now; a new one takes the sheet
 * of an item that leaves (that half's first), else a new sheet. */
function put(middle: MiddleState, left: string, right: string | null, use: Half): MiddleState {
  const out = [middle.left, middle.right].filter((one): one is Sheet => !!one);
  const free = out.filter((one) => one.page !== left && one.page !== right);
  const take = (item: string, was: Sheet | null): Sheet => {
    const own = out.find((one) => one.page === item);
    if (own) return own;
    const spare = was && free.includes(was) ? was : free[0];
    if (!spare) return sheet(item);
    free.splice(free.indexOf(spare), 1);
    return { key: spare.key, page: item };
  };
  const first = take(left, middle.left);
  return settled({ ...middle, left: first, right: right === null ? null : take(right, middle.right), use });
}

/** An item pressed: it fills the middle, and what was there gives way. */
export const filled = (middle: MiddleState, item: string): MiddleState => (middle.left?.page === item && !middle.right ? middle : put(middle, item, null, "left"));
/** The overview: nothing is out. */
export const cleared = (middle: MiddleState): MiddleState => (middle.left ? settled({ ...middle, left: null, right: null }) : middle);

/** Whether an item can take the place of one of two. */
export const canReplace = (middle: MiddleState, item: string): boolean => both(middle) && !halfOf(middle, item);
/** An item in the place of one of the two, in use there; the other stays as it is. */
export const replaced = (middle: MiddleState, half: Half, item: string): MiddleState =>
  (canReplace(middle, item) ? settled({ ...middle, [half]: { key: middle[half]!.key, page: item }, use: half }) : middle);

/** Whether an item can go beside the only one out. */
export const hasRoom = (middle: MiddleState, item: string): boolean => !!middle.left && !middle.right && middle.left.page !== item;
/** An item let go at one side of the only one out, or put beside it ("Put beside": at its right), in use there. Where there
 * is no room beside, it fills the middle. */
export function placed(middle: MiddleState, item: string, side: Half = "right"): MiddleState {
  if (!hasRoom(middle, item)) return filled(middle, item);
  const there = middle.left!.page;
  return side === "left" ? put(middle, item, there, "left") : put(middle, there, item, "right");
}

/** A blank page of the browser, beside the only one out where there is room, else filling the middle. What was in use there
 * stays so, and with it the ask bar: nothing can be asked of a blank page. `alone`: only the one in use shows (a narrow
 * middle), so it is. */
export function withBlank(middle: MiddleState, alone: boolean): MiddleState {
  const next = halfOf(middle, BLANK_WEB) ? middle : placed(middle, BLANK_WEB), half = halfOf(next, BLANK_WEB)!;
  return using(next, alone ? half : otherHalf(half));
}
/** An address typed on the blank page `key`: the web page is there instead. One that is out already is brought into use. */
export const wentTo = (middle: MiddleState, key: number, item: string): MiddleState => (halfOf(middle, item) ? setAside(middle, key) : turned(middle, key, item));

/** The sheet `key` turned to another of the goal's conversations, chosen in its head: only that sheet changes. An
 * answer's place in the middle stays an answer's. */
export function turned(middle: MiddleState, key: number, item: string): MiddleState {
  const half = halfAt(middle, key), was = half && middle[half]!.page;
  if (!half || !was) return filled(middle, item);
  if (halfOf(middle, item)) return using(middle, halfOf(middle, item)!);
  const id = item === THREAD_ITEM ? null : chatOf(item);
  return settled({ ...middle, [half]: { key, page: item }, use: half, ...(id && isAnswer(middle, was) ? { chat: { ...middle.chat!, id } } : {}) });
}

/** The sheet `key` leaves the middle (its page was deleted, or its making taken back). The other then has it. */
export function setAside(middle: MiddleState, key: number): MiddleState {
  const half = halfAt(middle, key);
  return half ? settled({ ...middle, [half]: null, use: otherHalf(half) }) : middle;
}
/** One of the two closed by the user: the other fills the middle. An answer gives back what gave way for it. */
export function closed(middle: MiddleState, key: number): MiddleState {
  const half = halfAt(middle, key);
  if (!half || !both(middle)) return middle;
  const gave = isAnswer(middle, middle[half]!.page) ? middle.chat!.gave : undefined;
  return gave && canReplace(middle, gave) ? using(replaced(middle, half, gave), otherHalf(half)) : setAside(middle, key);
}

/** The one of the two that is in use. */
export const using = (middle: MiddleState, half: Half): MiddleState => (!middle[half] || middle.use === half ? middle : settled({ ...middle, use: half }));
/** The sheet `key` is the one in use. */
export function usingSheet(middle: MiddleState, key: number): MiddleState {
  const half = halfAt(middle, key);
  return half ? using(middle, half) : middle;
}

/** The web page `item` was browsed to `url`, whose title is `title` (the pane says so as it goes). */
export function browsed(middle: MiddleState, item: string, url: string, title: string): MiddleState {
  const was = middle.web?.[item];
  if (!isWeb(item) || (was ? was.url === url && was.title === title : url === item && !title)) return middle;
  const rest = Object.entries(middle.web ?? {}).filter(([one]) => one !== item);
  return { ...middle, web: Object.fromEntries([...rest, [item, { url, title }]].slice(-BROWSED_MAX)) };
}
/** Where the web page `item` is now: the address it was browsed to, else the one it was opened at. */
export const webAt = (middle: MiddleState, item: string): string => middle.web?.[item]?.url ?? item;

/** The conversation a question asked under the one in use goes on with: the one in use, when it is a conversation; the
 * last one asked about the one in use; null for a new one. */
export function goesOnAt(middle: MiddleState): string | null {
  const used = inUse(middle), asked = middle.chat?.about === used ? chatItem(middle.chat!.id) : null;
  const on = used !== null && isChat(used) ? used : asked;
  return on === null || on === NEW_CHAT ? null : chatOf(on);
}
/** A question asked under the one in use went to the conversation `id` (§6.1): it opens beside what it was asked about,
 * in use, and what gave way for it comes back when it is closed. Asked under a conversation, that one's sheet turns to
 * `id` when it is another one now, and nothing else moves. */
export function asked(middle: MiddleState, id: string): MiddleState {
  const item = chatItem(id), used = inUse(middle), there = otherHalf(middle.use);
  if (used === null || used === BLANK_WEB) return arrived(middle, item);
  if (used === item || used === THREAD_ITEM) return middle;
  if (isChat(used)) return turned(middle, middle[middle.use]!.key, item);
  const stood = middle[there]?.page;
  const gave = !stood || stood === item || isBlank(stood) ? undefined : isAnswer(middle, stood) ? middle.chat!.gave : stood;
  const chat: ChatAsked = { id, about: used, ...(gave ? { gave } : {}) };
  if (stood === item) return using({ ...middle, chat: { ...chat, ...(middle.chat?.gave ? { gave: middle.chat.gave } : {}) } }, there);
  return settled({ ...middle, chat, [there]: stood ? { key: middle[there]!.key, page: item } : sheet(item), use: there });
}

/** What the address says is in use, or a page gone to from inside another: an item already there is brought into use;
 * anything else fills the middle. A blank page in use is what the overview's address says too (`namedOf`), and stays. */
export function arrived(middle: MiddleState, item: string | null): MiddleState {
  if (item === null) return inUse(middle) === BLANK_WEB ? middle : cleared(middle);
  const half = halfOf(middle, item);
  return half ? using(middle, half) : filled(middle, item);
}
/** Two opened together, the left one first (a workbench, "Last time"). What is not there any more (`has`) is left out. */
export function laid(middle: MiddleState, pair: readonly (string | null)[], has: (page: string) => boolean): MiddleState {
  const [first, second] = pair.filter((one): one is string => !!one && (!isPage(one) || has(one)));
  if (!first) return middle;
  return second ? put(middle, first, second, "left") : filled(middle, first);
}

/** The view before this one (‹), and the one gone back from (›). Kept up as pages are renamed or deleted (`movedTo`,
 * `stillThere`), so each shows what is still there. */
export function back(middle: MiddleState): MiddleState {
  const to = middle.past.at(-1);
  if (!to) return middle;
  return { ...shown(middle, to), past: middle.past.slice(0, -1), ahead: [...seenOf(middle), ...middle.ahead].slice(0, PAST_MAX) };
}
export function forward(middle: MiddleState): MiddleState {
  const to = middle.ahead[0];
  if (!to) return middle;
  return { ...shown(middle, to), past: [...middle.past, ...seenOf(middle)].slice(-PAST_MAX), ahead: middle.ahead.slice(1) };
}
/** The middle as `view` has it. */
const shown = (middle: MiddleState, { left, right, use }: View): MiddleState => (left ? put(middle, left, right, use) : cleared(middle));
/** `next` after `was`, with the view `was` showed remembered to go back to, when the change showed another (not for ‹ › themselves). */
export function remembered(was: MiddleState, next: MiddleState): MiddleState {
  if (next === was || next.past !== was.past || sameView(was, next)) return next;
  return { ...next, past: [...was.past, ...seenOf(was)].slice(-PAST_MAX), ahead: [] };
}

/** A page's id once `from` is `to`: its own, or that of a page under it. */
export const nowAt = (from: string, to: string) => (page: string) => (page === from ? to : page.startsWith(`${from}/`) ? to + page.slice(from.length) : page);
/** Everything the middle names: what is out, and what it remembers. */
export const everyItem = (middle: MiddleState): string[] =>
  [middle.left?.page, middle.right?.page, middle.chat?.about, middle.chat?.gave, ...middle.last ?? [], ...[...middle.past, ...middle.ahead].flatMap((view) => [view.left, view.right])].filter((item): item is string => !!item);
/** A page moved or renamed, with the pages under it: what is out, and what is remembered, follows it. */
export function movedTo(middle: MiddleState, from: string, to: string): MiddleState {
  const now = nowAt(from, to), maybe = (page: string | null) => page && now(page);
  if (!everyItem(middle).some((page) => now(page) !== page)) return middle;
  const view = (one: View): View => ({ ...one, left: maybe(one.left), right: maybe(one.right) });
  const { chat } = middle;
  return settled({
    ...middle, left: middle.left && { ...middle.left, page: now(middle.left.page) }, right: middle.right && { ...middle.right, page: now(middle.right.page) },
    last: middle.last && [now(middle.last[0]), maybe(middle.last[1])],
    ...(chat ? { chat: { ...chat, about: now(chat.about), ...(chat.gave ? { gave: now(chat.gave) } : {}) } } : {}),
    past: middle.past.map(view), ahead: middle.ahead.map(view),
  });
}

/** The same for a move heard of from elsewhere, for what the middle remembers: the sheets that are out go by themselves,
 * with the words in them (useOpenPage.ts). */
export function rememberedTo(middle: MiddleState, from: string, to: string): MiddleState {
  const moved = movedTo(middle, from, to);
  return moved === middle ? middle : settled({ ...moved, left: middle.left, right: middle.right });
}

/** Only what is still there (`has`): a page deleted, or moved from elsewhere, leaves the middle and is forgotten. A sheet
 * that `holds` stays whatever became of its page: it may hold words not saved yet, and says itself what happened to it
 * (the notes' own banner); or its page was made a moment ago and no list has it yet. A web page and a conversation are
 * in no list of the notes: they stay. */
export function stillThere(middle: MiddleState, has: (page: string) => boolean, holds: (sheet: Sheet) => boolean = () => false): MiddleState {
  const there = (page: string | null) => page === null || !isPage(page) || has(page);
  const staying = (one: Sheet | null) => (one && (there(one.page) || holds(one)) ? one : null);
  const left = staying(middle.left), right = staying(middle.right), out = (page: string | null) => left?.page === page || right?.page === page;
  // A view that showed a page no longer there is none to go back to.
  const seen = (view: View) => there(view.left) && there(view.right);
  const past = middle.past.filter(seen), ahead = middle.ahead.filter(seen);
  const lost = middle.last?.some((one) => !there(one) && !out(one)), gone = !there(middle.chat?.gave ?? null);
  if (left === middle.left && right === middle.right && past.length === middle.past.length && ahead.length === middle.ahead.length && !lost && !gone) return middle;
  const [first, second] = (middle.last ?? []).filter((one): one is string => !!one && (there(one) || out(one)));
  const chat = gone ? { id: middle.chat!.id, about: middle.chat!.about } : middle.chat;
  return settled({ ...middle, left, right, use: (middle.use === "left" ? left : right) ? middle.use : otherHalf(middle.use), last: first ? [first, second ?? null] : null, chat, past, ahead });
}

/* ── Workbenches ── */

/** The workbench whose two these are, the left one at the left; one in use before one archived. */
export function benchOut<Row extends { archived: boolean; items: readonly BenchItem[] }>(middle: MiddleState, rows: readonly Row[]): Row | null {
  const pair = pairOf(middle);
  return pair && benchOfPair(pair, rows);
}
export function benchOfPair<Row extends { archived: boolean; items: readonly BenchItem[] }>([left, right]: Pair, rows: readonly Row[]): Row | null {
  const its = right === null ? [] : rows.filter(({ items }) => items.length === 2 && isItem(items[0], left) && isItem(items[1], right));
  return its.find((row) => !row.archived) ?? its[0] ?? null;
}

/** An item as a list's entry (the home node's lists, and a workbench's page); null for one no page can name (an address
 * with a blank in it), and for what is blank. */
export function entryOf(item: string): BenchItem | null {
  if (isBlank(item)) return null;
  const chat = chatOf(item);
  if (chat !== null) return /^[A-Za-z0-9_-]{1,64}$/.test(chat) ? { kind: "chat", id: chat } : null;
  if (isWeb(item)) return /^\S{1,8000}$/.test(item) ? { kind: "web", url: item } : null;
  return item.length <= 1000 ? { kind: "page", page: item } : null;
}
/** A web page as an item here: its address as a page of the notes can say it, which is how the home node's lists name it.
 * Every address that comes in is made this. */
export const webItem = rowUrl;
export const entriesOf = (items: readonly (string | null)[]): BenchItem[] => items.flatMap((item) => (item === null ? [] : entryOf(item) ?? []));
/** The item an entry is. */
export const itemFrom = (entry: BenchItem): string => (entry.kind === "page" ? entry.page : entry.kind === "web" ? entry.url : chatItem(entry.id));
/** Whether an entry is this item, however its address was written. */
export const isItem = (entry: BenchItem, item: string): boolean => { const one = entryOf(item); return !!one && sameItem(entry, one); };

/* ── Stored on this device ── */

/** Where a goal's middle, its reading places and the width of two unnamed ones are stored (`now`, which is no workbench's
 * id); a workbench's own width is stored under its id. The keys still say `desk`, and the conversation asked for is
 * still `talk` there: what a device has stored keeps opening. */
export const middleScope = (goal: string, bench: string | null = null): string => `${goal}/${bench ?? "now"}`;
const KEY = (scope: string) => `zirma.desk.${scope}`;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string" && !!one) : []);

/** Where web pages were browsed to, as it was stored. */
function browsedIn(stored: unknown): Record<string, Browsed> {
  const out: [string, Browsed][] = [];
  for (const [item, at] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
    const { url, title } = (at ?? {}) as { url?: unknown; title?: unknown };
    if (isWeb(item) && typeof url === "string" && isWeb(url)) out.push([item, { url, title: text(title).slice(0, 300) }]);
  }
  return Object.fromEntries(out.slice(-BROWSED_MAX));
}
/** The middle as it was left, read as carefully as anything stored in the browser. */
export function restored(stored: unknown): MiddleState {
  if (!stored || typeof stored !== "object") return EMPTY;
  const k = stored as Record<string, unknown>, saved = (page: unknown) => (text(page) ? sheet(text(page)) : null);
  const said = (k.talk ?? {}) as Record<string, unknown>, [first, second] = names(k.last), web = browsedIn(k.web);
  return settled({
    ...EMPTY, left: saved(k.left), right: saved(k.right), use: k.use === "right" ? "right" : "left", last: first ? [first, second ?? null] : null,
    ...(Object.keys(web).length ? { web } : {}),
    ...(text(said.id) ? { chat: { id: text(said.id), about: text(said.about), ...(text(said.gave) ? { gave: text(said.gave) } : {}) } } : {}),
  });
}
const storedPage = (one: Sheet | null) => (one && one.page !== BLANK_WEB ? one.page : null);
export const storedAs = ({ left, right, use, last, web, chat }: MiddleState) => ({
  left: storedPage(left), right: storedPage(right), use, ...(last ? { last } : {}), ...(web && Object.keys(web).length ? { web } : {}), ...(chat ? { talk: chat } : {}),
});

/** A goal's middle, as this device last had it. `folder`: the goal's now; renamed since, its pages have other names. */
export function readMiddle(goal: string, folder?: string): MiddleState {
  const stored = readValue(KEY(middleScope(goal))), was = (stored as { folder?: unknown } | null)?.folder;
  return folder && typeof was === "string" ? movedTo(restored(stored), was, folder) : restored(stored);
}
export const storeMiddle = (goal: string, middle: MiddleState, folder?: string): void => writeValue(KEY(middleScope(goal)), { ...storedAs(middle), folder });
/** What is in use there, what is out beside it, and what the conversation in use was asked about: read by the workspace's
 * page to say what is open (page.tsx), without the middle itself. */
export const storedInUse = (goal: string): string | null => inUse(readMiddle(goal));
export const storedBeside = (goal: string): string | null => besideOf(readMiddle(goal));
export function storedChatAbout(goal: string): string | null {
  const middle = readMiddle(goal), used = inUse(middle);
  return used && middle.chat && chatOf(used) === middle.chat.id ? middle.chat.about : null;
}

/** Where each page was read and written in this goal (desk.md §3.2 step 2): stored apart for each goal, so a page read
 * in one does not move it in another. The pages most lately left, at most `PLACES`. */
const PLACES_KEY = (goal: string) => `${KEY(middleScope(goal))}.places`;
const PLACES = 60;
const isAt = (value: unknown): value is { block: number; print: string | null } => {
  const at = value as { block?: unknown; print?: unknown } | null;
  return !!at && typeof at === "object" && Number.isInteger(at.block) && (at.print === null || typeof at.print === "string");
};
function placeFrom(value: unknown): NotePlace | null {
  const stored = value as { top?: unknown; caret?: unknown } | null;
  if (!stored || typeof stored !== "object" || !isAt(stored.top) || typeof (stored.top as { dy?: unknown }).dy !== "number") return null;
  const top = stored.top as NotePlace["top"];
  const caret = isAt(stored.caret) && Number.isInteger((stored.caret as { at?: unknown }).at) ? stored.caret as NonNullable<NotePlace["caret"]> : undefined;
  return { top: { block: top.block, print: top.print, dy: top.dy }, ...(caret ? { caret: { block: caret.block, print: caret.print, at: caret.at } } : {}) };
}
const placesOf = (goal: string): [string, unknown][] => {
  const stored = readValue(PLACES_KEY(goal));
  return Array.isArray(stored) ? stored.filter((one): one is [string, unknown] => Array.isArray(one) && typeof one[0] === "string") : [];
};
const storePlaces = (goal: string, places: readonly [string, unknown][]) => writeValue(PLACES_KEY(goal), places.slice(0, PLACES));
export function placeOn(goal: string, page: string): NotePlace | null {
  const one = placesOf(goal).find(([id]) => id === page);
  return one ? placeFrom(one[1]) : null;
}
export const storePlace = (goal: string, page: string, place: NotePlace): void =>
  storePlaces(goal, [[page, place], ...placesOf(goal).filter(([id]) => id !== page)]);
/** A page moved or renamed, with the pages under it: where each was read goes with it (as `movedTo` does for the middle). */
export function placesMoved(goal: string, from: string, to: string): void {
  const stored = placesOf(goal), now = nowAt(from, to);
  if (stored.some(([id]) => now(id) !== id)) storePlaces(goal, stored.map(([id, place]) => [now(id), place]));
}
