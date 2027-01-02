/** How a goal's own lists are written (docs/design/desk.md §17.7), all as rows of `links` blocks.
 *
 * A workbench is a name for two things side by side: a page under the folder's overview, `Overview/<its name>.md`, with an id
 * that never changes and one block of exactly those two, the left one first. The main thread is `zirma://chat/main`, so
 * the row still leads there after the user started it anew.
 *
 * ---
 * zirma-bench: b3f2a9c81d04e
 * created: 2026-12-23
 * ---
 * ```zirma
 * widget: links
 * - Goals/Machine learning/Backpropagation.md
 * - https://course.example.edu/lecture-9
 * ```
 *
 * The overview itself lists what the goal has that is not a page of its folder (web pages, pages of the notes from
 * elsewhere, conversations), and what the user keeps at hand (`| pin`), each in its own order (`overviewItems`). The benches'
 * order is one line of it (`benches: b3f…, b81…`).
 *
 * The groups the user put the links in (§17.1) are blocks of their own, each with its name, in the groups' order; one
 * with no rows is a group with nothing in it. A block that says none holds what is in no group:
 *
 * ```zirma
 * widget: links
 * group: Applications
 * - https://jobs.example.org
 * ```
 *
 * What a device has open, how wide, and where it was read to is that device's own and never comes here. The pages are
 * the truth; `goal_goals.benches` is the index of the benches, read again with the folder (domain.ts `indexGoals`).
 * What the user does to them is benches.ts. */
import { existsSync, readdirSync } from "node:fs";
import { addressRef, localDate, newId, nowShows, wordsIn, type Migration, type World } from "@zirma/module-kit";
import { type Library, type NotesPages, safeName } from "@zirma/module-notes";
import { asLinks, benchText, kindNow, newWidget, parsePage, propOf, readLink, readWidget, rowsOf, setProperty, WIDGET_LANG, widgetOf, withProp, withRows, writeLink, writeWidget, type DeskLink, type DoorTo } from "@zirma/module-notes/markdown";
import { OLD_UNNAMED, UNNAMED } from "./names.ts";
import { inOrder, rowUrl, sameItem, type BenchItem, type GoalBench, type GoalItems, type KeptItem } from "./types.ts";

export const BENCHES_MIGRATIONS: Migration[] = [{
  id: "goal:4",
  sql: "ALTER TABLE goal_goals ADD COLUMN benches TEXT NOT NULL DEFAULT '[]';",
}];

/** The property of a bench's page that makes it one: its id. A page there without it is a page like any other. */
const ID = "zirma-bench";
/** The workbench a page says it is; null for a page like any other. */
export const benchIdIn = (text: string): string | null => parsePage(text).front?.props[ID] || null;
/** The property of the overview that says the benches' order. */
const ORDER = "benches";

/** An id for a page that has another's; a device makes its own the same way (packages/ui benches.ts `newId`). */
const newBenchId = () => `b${newId().replace(/[^A-Za-z0-9]/g, "").slice(-16)}`;
/** A property as it was given to `setProperty`, which writes words with a quote or a backslash in them as JSON. */
function said(value: string | undefined): string {
  if (!value?.includes("\\")) return value ?? "";
  try { return JSON.parse(`"${value}"`) as string; } catch { return value; }
}
export const titleOf = (page: string) => page.slice(page.lastIndexOf("/") + 1);

/* ── The page ── */

/** The name the user gave a bench: the one written in its page while the file is still called after it, else the file's
 * own (renamed in the Finder, or in another app). */
export function nameOf(title: string, given: string): string {
  if (!given) return title;
  const bases = safeName(given) ? [safeName(given)] : [UNNAMED, OLD_UNNAMED];
  // Whatever its capitals: the file keeps those it was made with (a disk that does not tell them apart would say the
  // name is taken).
  const file = title.toLowerCase();
  return bases.map((base) => base.toLowerCase()).some((base) => file === base || (file.startsWith(`${base} `) && /^\d+$/.test(file.slice(base.length + 1)))) ? given : title;
}
/** A bench's page with its name kept in it where the file's name does not say it. */
export const withName = (text: string, title: string, name: string) => setProperty(text, "name", title === name ? null : name);

const doorOf = (item: BenchItem): DoorTo => (item.kind === "page" ? { kind: "page", target: item.page } : item.kind === "web" ? { kind: "web", url: rowUrl(item.url) } : item);

/** A page a row names, by its path in the notes. Zirma writes the whole path; one written by hand may be the path in
 * the goal's folder, as on the overview. One that is nowhere is taken as it is written: it was deleted. */
function pageNamed(library: Library, folder: string, target: string): string {
  const there = (page: string) => { try { return existsSync(library.file(page)); } catch { return false; } };
  return !there(target) && there(`${folder}/${target}`) ? `${folder}/${target}` : target;
}

/** A row of a list as the item it leads to, or null for one Zirma found that the user has not taken. */
function itemOf(library: Library, folder: string, { name, to, found }: DeskLink): BenchItem | null {
  if (found !== undefined) return null;
  return { ...(to.kind === "page" ? { kind: "page" as const, page: pageNamed(library, folder, to.target) } : to), ...(name ? { name } : {}) };
}

/** One row of a page's lists: its words, the item it leads to (null: none of the user's), and whether it is marked as
 * kept at hand. */
interface Row { text: string; item: BenchItem | null; pin: boolean }
/** The setting of a list that makes it a group of the user's links: what they called it. */
const GROUP = "group";
/** One of a page's lists: the group it is (null: none), and its rows in order. `at`: which of the lists in the page it
 * is; one not written yet has none. */
interface List { at?: number; group: string | null; rows: Row[] }

/** The blocks of a page that are lists. A `doors` block of before is read as the links it is. */
const listBlocks = (body: string) => parsePage(body).blocks.flatMap((source) => {
  const widget = widgetOf(source.block);
  return widget && kindNow(widget.kind) === "links" ? [{ source, widget: asLinks(widget) }] : [];
});
/** A page's lists, in order. */
const listsIn = (library: Library, folder: string, text: string): List[] => listBlocks(text).map(({ widget }, at) => ({
  at, group: propOf(widget, GROUP) || null,
  rows: rowsOf(widget).map((row): Row => { const link = readLink(row); return { text: row, item: link && itemOf(library, folder, link), pin: !!link?.pin }; }),
}));
const allRows = (lists: readonly List[]): Row[] => lists.flatMap((list) => list.rows);
const rowFor = (item: BenchItem, pin = false): Row => ({ text: writeLink({ name: item.name ?? "", to: doorOf(item), pin }), item, pin });

/** The page with its lists as `change` leaves them; every other character stays as it was. In another order, they
 * change places among themselves, and what stands between them stays. A new one is written after the one before it, and
 * in a page with none, after everything; with nothing to say it is not written. */
function changingLists(library: Library, folder: string, text: string, change: (lists: readonly List[]) => readonly List[]): string {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = text.slice(bom.length), eol = body.includes("\r\n") ? "\r\n" : "\n", gap = `${eol}${eol}`;
  const blocks = listBlocks(body), was = listsIn(library, folder, body);
  const next = change(was).filter((list) => list.at !== undefined || list.group !== null || list.rows.length);
  /** A list as its block: as it is in the page while nothing in it changed. */
  const written = (list: List): string => {
    const old = list.at === undefined ? null : was[list.at], from = list.at === undefined ? null : blocks[list.at];
    if (old && from && old.group === list.group && old.rows.length === list.rows.length && old.rows.every((row, nth) => row.text === list.rows[nth].text)) return body.slice(from.source.start, from.source.end);
    const widget = from?.widget ?? readWidget(newWidget("links"))!;
    const words = writeWidget(withRows((old?.group ?? null) === list.group ? widget : withProp(widget, GROUP, list.group), list.rows.map((row) => row.text)));
    return `\`\`\`${WIDGET_LANG}${eol}${words.split("\n").join(eol)}${eol}\`\`\``;
  };
  const places = next.flatMap((list) => list.at ?? []).sort((a, b) => a - b), into = new Map(places.map((place) => [place, [] as string[]]));
  let turn = -1;
  for (const list of next) { if (list.at !== undefined) turn += 1; into.get(places[Math.max(turn, 0)])?.push(written(list)); }
  const out = blocks.reduceRight((page, { source }, at) => {
    const here = into.get(at), before = page.slice(0, source.start), after = page.slice(source.end);
    if (here) return before + here.join(gap) + after;
    const rest = after.replace(/^(?:[ \t]*\r?\n)+/, "");
    return rest ? before + rest : `${before.trimEnd()}${eol}`;
  }, body);
  if (places.length || !next.length) return bom + out;
  const end = out.trimEnd();
  return `${bom}${end}${end && gap}${next.map(written).join(gap)}${eol}`;
}

/* ── A workbench's two ── */

/** Where what is in no group goes while a page has no list for it. */
const NO_GROUP: List = { group: null, rows: [] };

/** What a link or a page on a goal says, by ref. */
export const itemRefs = (item: BenchItem): string[] => (item.kind === "web" ? [addressRef(item.url)] : item.kind === "page" ? wordsIn(`note:${item.page}`) : []);
/** What a page of a goal has of other things is what stands on it now: of a link taken off it says nothing any more. */
export const saysOf = (world: World, page: string, items: readonly BenchItem[]): void => nowShows(world, `note:${page}`, items.flatMap(itemRefs));

/** What a page lists, in its order; a row that leads nowhere is left out and stays in the file. */
export function itemsOf(library: Library, folder: string, text: string): BenchItem[] {
  return allRows(listsIn(library, folder, text)).flatMap((row) => (row.item ? [row.item] : []))
    .filter((item, at, all) => all.findIndex((one) => sameItem(one, item)) === at);
}

/** The page with exactly these on it, in this order, in its first list. One it holds already keeps its row as it was
 * written; a row that leads to nothing of the user's stays, after them. */
export function holding(library: Library, folder: string, text: string, items: readonly BenchItem[]): string {
  return changingLists(library, folder, text, (lists) => {
    const rows = allRows(lists);
    const mine = items.filter((item, at) => items.findIndex((one) => sameItem(one, item)) === at)
      .map((item) => rows.find((row) => row.item && sameItem(row.item, item)) ?? rowFor(item));
    return (lists.length ? lists : [NO_GROUP]).map((list, nth) => ({ ...list, rows: [...(nth ? [] : mine), ...list.rows.filter((row) => !row.item)] }));
  });
}

/* ── What the overview lists: what the goal has from outside its folder, and what is at hand (§17.7) ── */

/** Which of the overview's two orders: everything the goal has that is not a page of its folder, or what the user keeps
 * at hand. A web page at hand has a row for each, so putting the one in order leaves the other as it is. */
export type ItemList = "kept" | "hand";

const inFolder = (folder: string, item: BenchItem) => item.kind === "page" && item.page.startsWith(`${folder}/`);
/** Whether a row says its item is at hand: it is marked so, or it is a page of the folder, which needs no row to be
 * the goal's (§17.8: what the overview listed before is at hand now). */
const atHand = (folder: string, row: Row) => !!row.item && (row.pin || inFolder(folder, row.item));

/** The rows of one of the two lists, by where they stand: one for each item. For what the goal has, that is its own
 * row, or while it has none the one that says it is at hand (an overview written before the two were apart). */
function rowsIn(folder: string, rows: readonly Row[], list: ItemList): number[] {
  const found: number[] = [];
  rows.forEach((row, at) => {
    if (!row.item || (list === "hand" ? !atHand(folder, row) : inFolder(folder, row.item))) return;
    const before = found.findIndex((one) => sameItem(rows[one].item!, row.item!));
    if (before === -1) found.push(at);
    else if (list === "kept" && rows[found[before]].pin && !row.pin) found[before] = at;
  });
  return found.sort((a, b) => a - b);
}

/** What the overview lists, both ways, and the groups its links are in. */
export function overviewItems(library: Library, folder: string, overview: string): GoalItems {
  const lists = listsIn(library, folder, overview), rows = allRows(lists), groupAt = lists.flatMap((list) => list.rows.map(() => list.group));
  const groups = groupsOf(lists);
  return {
    kept: rowsIn(folder, rows, "kept").map((at): KeptItem => ({ ...rows[at].item!, ...(groupAt[at] === null ? {} : { group: groupAt[at] }) })),
    hand: rowsIn(folder, rows, "hand").map((at) => rows[at].item!),
    ...(groups.length ? { groups } : {}),
  };
}

/** Where an item goes in the goal's own list: before another, in the group that one is in; else last in a group, and with
 * none said, last of those in none. */
export interface ItemPlace { before?: BenchItem; group?: string }

/** The groups the lists are, each once, in the user's order. */
const groupsOf = (lists: readonly List[]): string[] => [...new Set(lists.flatMap((list) => list.group ?? []))];
/** The lists with one for this group, after the others or before the one that is `at` among them; the one for what is in
 * no group goes first. */
function withGroup(lists: readonly List[], group: string | null, at?: number): readonly List[] {
  if (lists.some((list) => list.group === group)) return lists;
  if (group === null) return [NO_GROUP, ...lists];
  const next = at === undefined ? undefined : groupsOf(lists)[at], place = next === undefined ? lists.length : lists.findIndex((list) => list.group === next);
  return lists.toSpliced(place, 0, { group, rows: [] });
}
/** The lists with a row put in: before one of `mine`, when that is in the group said or none is; else last in the group. */
function withRow(lists: readonly List[], row: Row, mine: readonly Row[], { before, group }: ItemPlace): readonly List[] {
  const next = before && mine.find((one) => sameItem(one.item!, before)), home = next && lists.find((list) => list.rows.includes(next));
  if (next && home && (group === undefined || home.group === group)) return lists.map((list) => (list === home ? { ...list, rows: list.rows.toSpliced(list.rows.indexOf(next), 0, row) } : list));
  const all = withGroup(lists, group ?? null), last = all.find((list) => list.group === (group ?? null));
  return all.map((list) => (list === last ? { ...list, rows: [...list.rows, row] } : list));
}
/** The rows of one of the two lists, as they are. */
const mineIn = (folder: string, lists: readonly List[], list: ItemList): Row[] => { const rows = allRows(lists); return rowsIn(folder, rows, list).map((at) => rows[at]); };

/** The overview with these in one of its lists, each in its place there; the ones there already are passed over. What is
 * put at hand is the goal's too, by a row of its own: each list has its own order. */
export function withItems(library: Library, folder: string, overview: string, list: ItemList, items: readonly BenchItem[], place: ItemPlace = {}): string {
  const put = (lists: readonly List[], into: ItemList, item: BenchItem, where: ItemPlace): readonly List[] => {
    if (into === "kept" && inFolder(folder, item)) return lists;
    const mine = mineIn(folder, lists, into);
    if (mine.some((row) => sameItem(row.item!, item))) return lists;
    // Said by the name it goes by already, when it has a row in the other list.
    const name = item.name ?? allRows(lists).find((row) => row.item && sameItem(row.item, item))?.item?.name;
    return withRow(lists, rowFor({ ...item, ...(name ? { name } : {}) }, into === "hand"), mine, where);
  };
  return changingLists(library, folder, overview, (was) => {
    const theirs = list === "hand" ? items.reduce((lists, item) => put(lists, "kept", item, {}), was) : was;
    // Before one that is there already, not one of these: put in one at a time, they stay in the order they came in.
    const { before, group } = place, there = before && mineIn(folder, theirs, list).some((row) => sameItem(row.item!, before));
    return items.reduce((lists, item) => put(lists, list, item, there ? place : { group }), theirs);
  });
}

/** The lists with these of what the goal has put in another place of its own list; one it has not is passed over. */
const placed = (folder: string, was: readonly List[], items: readonly BenchItem[], place: ItemPlace): readonly List[] => items.reduce((lists, item) => {
  const all = apart(folder, lists), mine = mineIn(folder, all, "kept"), row = mine.find((one) => sameItem(one.item!, item));
  if (!row || (place.before && sameItem(row.item!, place.before))) return lists;
  return withRow(all.map((list) => (list.rows.includes(row) ? { ...list, rows: list.rows.filter((one) => one !== row) } : list)), row, mine, place);
}, was);
/** The overview with these of what the goal has dragged to another place of its own list. */
export const withItemsPlaced = (library: Library, folder: string, overview: string, items: readonly BenchItem[], place: ItemPlace): string =>
  changingLists(library, folder, overview, (was) => placed(folder, was, items, place));

/** The overview without these in one of its lists. Taken off the goal, they are not at hand either; no longer at hand, a
 * web page or a page from elsewhere is still the goal's. */
export function withoutItems(library: Library, folder: string, overview: string, list: ItemList, items: readonly BenchItem[]): string {
  return changingLists(library, folder, overview, (lists) => {
    const rows = allRows(lists);
    const gone = (row: Row) => !!row.item && items.some((one) => sameItem(one, row.item!));
    const own = (item: BenchItem) => rows.some((row) => row.item && !row.pin && sameItem(row.item, item));
    const left = (row: Row): Row[] => {
      if (!gone(row)) return [row];
      if (list === "kept") return inFolder(folder, row.item!) ? [row] : [];
      if (!atHand(folder, row)) return [row];
      return inFolder(folder, row.item!) || own(row.item!) ? [] : [rowFor(row.item!)];
    };
    return lists.map((one) => ({ ...one, rows: one.rows.flatMap(left) }));
  });
}

/** An overview's lists with a row of its own for everything the goal has: what an overview from before the two orders only marks
 * as at hand gets one, right before that. */
function apart(folder: string, lists: readonly List[]): List[] {
  const shared = new Set(mineIn(folder, lists, "kept").filter((row) => row.pin));
  return lists.map((list) => ({ ...list, rows: list.rows.flatMap((row) => (shared.has(row) ? [rowFor(row.item!), row] : [row])) }));
}
/** The overview with these of one of its lists in this order, in the places they have there now; every other row stays
 * where it is. */
export function withItemsInOrder(library: Library, folder: string, overview: string, list: ItemList, items: readonly BenchItem[]): string {
  return changingLists(library, folder, overview, (was) => {
    const lists = apart(folder, was), rows = allRows(lists), mine = rowsIn(folder, rows, list);
    const wanted = items.flatMap((item) => mine.find((at) => sameItem(rows[at].item!, item)) ?? []).filter((at, nth, all) => all.indexOf(at) === nth);
    const places = [...wanted].sort((a, b) => a - b);
    // In that order already: nothing is written.
    if (places.every((place, nth) => place === wanted[nth])) return was;
    const next = rows.slice();
    places.forEach((place, nth) => { next[place] = rows[wanted[nth]]; });
    let from = 0;
    return lists.map((one) => ({ ...one, rows: next.slice(from, (from += one.rows.length)) }));
  });
}

/* ── The groups of its links (§17.1) ── */

/** The overview with a group of this name, `at` its place among the others, and these of the goal's links in it. */
export const withLinkGroup = (library: Library, folder: string, overview: string, { name, at, items = [] }: { name: string; at?: number; items?: readonly BenchItem[] }): string =>
  changingLists(library, folder, overview, (was) => placed(folder, withGroup(was, name, at), items, { group: name }));
/** The overview with a group called something else. */
export const withLinkGroupNamed = (library: Library, folder: string, overview: string, name: string, to: string): string =>
  changingLists(library, folder, overview, (was) => was.map((list) => (list.group === name ? { ...list, group: to } : list)));
/** The overview with its groups in this order; one the order leaves out keeps its place. */
export function withLinkGroupsInOrder(library: Library, folder: string, overview: string, names: readonly string[]): string {
  return changingLists(library, folder, overview, (was) => {
    const order = inOrder(groupsOf(was), names), grouped = order.flatMap((name) => was.filter((list) => list.group === name));
    let next = 0;
    return was.map((list) => (list.group === null ? list : grouped[next++]));
  });
}
/** The overview without a group: what was in it is in none, after what was in none before. */
export function withoutLinkGroup(library: Library, folder: string, overview: string, name: string): string {
  return changingLists(library, folder, overview, (was) => {
    const freed = was.filter((list) => list.group === name), home = was.find((list) => list.group === null) ?? freed[0];
    if (!home) return was;
    const rows = allRows([...(home.group === null ? [home] : []), ...freed]);
    return was.filter((list) => list === home || list.group !== name).map((list) => (list === home ? { ...list, group: null, rows } : list));
  });
}
/** What an overview calls its groups of links, in order. */
export const linkGroupsIn = (library: Library, folder: string, overview: string): string[] => groupsOf(listsIn(library, folder, overview));

/* ── A bench's page ── */

/** A new bench's page. */
export function benchPageText(input: { id: string; name: string; items: readonly BenchItem[] }, title: string): string {
  const rows = input.items.filter((item, at) => input.items.findIndex((one) => sameItem(one, item)) === at).map((item) => rowFor(item).text);
  const text = `---\n${ID}: ${input.id}\ncreated: ${localDate()}\n---\n${benchText([newWidget("links", { rows })])}`;
  return withName(text, title, input.name);
}

/** The page put away, or taken out again. */
export const withArchived = (text: string, archived: boolean): string => setProperty(text, "archived", archived ? "yes" : null);

/* ── The folder ── */

interface BenchFile { bench: GoalBench; created: string; fp: string; text: string }

/** The pages right under a page, by their names, as the folder has them now. */
export function pagesIn(library: Library, under: string): string[] {
  let entries: Array<{ name: string; dir: boolean }>;
  try {
    entries = readdirSync(library.folder(under), { withFileTypes: true }).filter((entry) => !entry.name.startsWith(".")).map((entry) => ({ name: entry.name, dir: entry.isDirectory() }));
  } catch { return []; }
  return [...new Set(entries.flatMap(({ name, dir }) => (dir ? [name] : /\.md$/i.test(name) ? [name.slice(0, -3)] : [])))].sort((a, b) => a.localeCompare(b)).map((title) => `${under}/${title}`);
}

/** Every bench's page under this one (the overview, by any name it has had), at any depth: one made under another, before the
 * benches were one level, is listed like the rest (§17.8). */
function benchFiles(library: Library, folder: string, under: string): BenchFile[] {
  return pagesIn(library, under).flatMap((page) => {
    const title = titleOf(page);
    const read = library.read(page);
    const props = read ? parsePage(read.text).front?.props : undefined;
    const id = props?.[ID];
    if (!read || !id || !/^[\w-]{1,64}$/.test(id)) return benchFiles(library, folder, page);
    const bench: GoalBench = { id, name: nameOf(title, said(props.name)), archived: /^(yes|true)$/i.test(props.archived ?? ""), items: itemsOf(library, folder, read.text).slice(0, 2), page };
    return [{ bench, created: props.created ?? "", fp: read.fp, text: read.text }, ...benchFiles(library, folder, page)];
  });
}

/** The order an overview says, as ids. */
const orderIn = (overview: string): string[] => (parsePage(overview).front?.props[ORDER] ?? "").split(",").map((id) => id.trim()).filter(Boolean);
export const withOrder = (overview: string, ids: readonly string[]): string => setProperty(overview, ORDER, ids.length ? ids.join(", ") : null);

/** A folder's benches as its pages say them, in the overview's order; the ones it does not name after those, the oldest
 * first. `id`: the folder; `overviews`: the pages the overview may be; `overview`: its words. A page copied in the Finder carries the id of the
 * one it was copied from: the page the index has by that id (`known`) keeps it, and the other gets one of its own. */
export function readBenches(world: World, notes: NotesPages, folder: { id: string; overviews: readonly string[]; overview: string | null; known: ReadonlyMap<string, string> }): GoalBench[] {
  const { library } = notes.library(world);
  const read = () => folder.overviews.flatMap((overview) => benchFiles(library, folder.id, overview));
  let files = read();
  const owner = new Map<string, string>();
  for (const { bench } of files) if (!owner.has(bench.id) || folder.known.get(bench.id) === bench.page) owner.set(bench.id, bench.page);
  const copies = files.filter(({ bench }) => owner.get(bench.id) !== bench.page);
  if (copies.length) {
    for (const { bench, fp, text } of copies) notes.save(world, { id: bench.page, base: fp, text: setProperty(text, ID, newBenchId()) });
    // One that could not be written has its turn next time.
    files = read().filter(({ bench }, at, all) => owner.get(bench.id) === bench.page || all.findIndex((one) => one.bench.id === bench.id) === at);
  }
  for (const { bench, text } of files) saysOf(world, bench.page, itemsOf(library, folder.id, text));
  const order = new Map(orderIn(folder.overview ?? "").map((id, at) => [id, at]));
  const rank = (id: string) => order.get(id) ?? order.size;
  return files.sort((a, b) => rank(a.bench.id) - rank(b.bench.id) || a.created.localeCompare(b.created) || a.bench.name.localeCompare(b.bench.name)).map(({ bench }) => bench);
}
