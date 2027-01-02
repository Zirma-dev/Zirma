/** What names a page in the other pages, and how it follows when that page is renamed or moved (docs/design/notes.md
 * 4.4 #5): the `[[links]]` in their words, and the rows of their links components (`Notes on sorting.md | pin`,
 * docs/design/workbench.md §16.4), which are no words of the page and in no index of links. Every way a page is moved
 * in Zirma goes through here: a rename, a move, and either of them taken back or done again (history.ts). */
import { alsoShows, carryThing, namedRef, type World } from "@zirma/module-kit";
import { recordStep } from "./history.ts";
import { readKept } from "./kept-format.ts";
import { keptRow, noteKept } from "./layer-store.ts";
import { inZirma, type Library, parentOf } from "./library.ts";
import { linkPage, linkSays, parsePage, type SourceBlock, withRowPages } from "./markdown/index.ts";
import { movedPath } from "./follow.ts";
import { indexOne, pageResolver, pathResolver, type PageResolver } from "./page-index.ts";
import { lineOfPage, namesSaid, refOfPage } from "./told.ts";
import { pageWrites } from "./writes.ts";

/** What names the page before it moves, read then: after the move the names no longer find it. */
export interface Names {
  /** The pages with a link to it in their words. */
  links: readonly string[];
  /** The links that name another page by the name alone this one is to have: that name may not say which one after it. */
  shared: ReadonlyArray<{ page: string; target: string; leads: string }>;
  /** The pages with a component, and which page a row of theirs led to. */
  parts: readonly string[];
  find: PageResolver;
}

/** The pages whose words may hold a component: told by the setting every component begins with. */
function pagesWithParts(world: World): string[] {
  return world.db.prepare("SELECT id FROM note_text WHERE body LIKE '%widget%'").all().map((row) => row.id as string);
}

/** Which page a component's row leads to, from the page it is on: the page whose whole path it is, as Zirma writes it
 * (modules/goals bench-page.ts reads it so too); else one beside that page or under its folder by its path there; else
 * the page a link of that name finds. A name no link can say (`C# basics`) is looked up as it is. */
function rowResolver(world: World): PageResolver {
  const link = pageResolver(world), path = pathResolver(world);
  return (target, from) => {
    if (path(target)?.toLowerCase() === target.toLowerCase()) return path(target);
    const resolve = linkSays(target) ? link : path;
    const folder = from ? parentOf(from) : null;
    const near = folder ? `${folder}/${target}` : null;
    const found = near ? resolve(near, from) : null;
    return near && found?.toLowerCase() === near.toLowerCase() ? found : resolve(target, from);
  };
}

/** What names this page, and the pages under it, now, before it goes to `to`. */
export function namesOf(world: World, page: string, to: string): Names {
  return {
    shared: world.db.prepare("SELECT l.page, l.target, l.resolved FROM note_links l JOIN note_pages p ON p.id = l.resolved WHERE lower(p.title) = lower(?) AND l.resolved != ? AND l.target NOT LIKE '%/%'")
      .all(to.split("/").pop()!, page).map((row) => ({ page: row.page as string, target: row.target as string, leads: row.resolved as string })),
    links: world.db.prepare("SELECT DISTINCT page FROM note_links WHERE resolved = ?").all(page).map((row) => row.page as string),
    parts: pagesWithParts(world),
    find: rowResolver(world),
  };
}

interface Edit { start: number; end: number; text: string }

/** The links in a block's words that named `from`, naming `to`. `shortName`: its name alone says which page it is. */
function linkEdits(source: SourceBlock, body: string, from: string, to: string, shortName: boolean): Edit[] {
  const { block } = source;
  if (!("content" in block)) return [];
  const edits: Edit[] = [];
  const slice = body.slice(source.start, source.end);
  const title = (id: string) => id.split("/").pop()!;
  let at = 0;
  for (const run of block.content) {
    if (run.t !== "wiki") continue;
    const found = slice.indexOf(run.raw, at);
    if (found === -1) continue;
    at = found + run.raw.length;
    const name = linkPage(run.target);
    const pointsHere = name.toLowerCase() === from.toLowerCase() || name.toLowerCase() === title(from).toLowerCase() || from.toLowerCase().endsWith(`/${name.toLowerCase()}`);
    if (!pointsHere) continue;
    const short = !name.includes("/") && shortName;
    const target = (short ? title(to) : to) + run.target.slice(linkPage(run.target).length === run.target.length ? run.target.length : run.target.search(/[#^]/));
    const raw = `${run.embed ? "!" : ""}[[${target}${run.alias !== undefined ? `|${run.alias}` : ""}]]`;
    if (raw !== run.raw) edits.push({ start: source.start + found, end: source.start + found + run.raw.length, text: raw });
  }
  return edits;
}

/** A page's links say these names now: a name that only some AI services may be told is told no others by way of this page
 * (core account-things.ts). The lines of Zirma's own pages are known by their words, which are others by it. */
function nameIn(world: World, page: string, before: string, after: string, names: readonly string[]): void {
  alsoShows(world, namedRef(refOfPage(page)), names);
  if (!inZirma(page)) return;
  const was = readKept(before).lines;
  for (const [nth, line] of readKept(after).lines.entries()) {
    if (!was[nth] || was[nth].text === line.text) continue;
    carryThing(world, lineOfPage(page, was[nth].text), lineOfPage(page, line.text));
    alsoShows(world, lineOfPage(page, line.text), names);
  }
}

/** Pages whose links or rows name the page that went from `from` to `to`, or a page under it, change them to where it
 * is now: only those that would no longer find it. So do links to another page that has the name it got: they say that
 * page's whole path, where its name alone no longer says which of the two. Each page is one save with its own fingerprint; a page that is
 * being changed elsewhere is skipped and reported, never written over. After the move, with the index read again. */
export function relink(world: World, library: Library, names: Names, from: string, to: string): { changed: string[]; skipped: string[] } {
  const move = { from, to, under: true };
  const now = (page: string) => movedPath(page, move) ?? page;
  const links = new Set(names.links.map(now));
  const parts = new Map(names.parts.map((page) => [now(page), page]));
  const titleTo = to.split("/").pop()!;
  const shortName = !world.db.prepare("SELECT count(*) AS n FROM note_pages WHERE lower(title) = lower(?) AND id != ? AND id != ?").get(titleTo, from, to)!.n;
  const find = parts.size ? rowResolver(world) : null;
  const finds = names.shared.length ? pageResolver(world) : null;
  /** The pages now named by their whole path, by the page the link is on. */
  const lost = new Map<string, Set<string>>();
  for (const one of names.shared) {
    const page = now(one.page), leads = now(one.leads);
    if (finds!(one.target, page) !== leads) lost.set(page, (lost.get(page) ?? new Set()).add(leads));
  }
  /** What a row on `page` says now to lead where it led, or null when it still does (or led nowhere). */
  const rowPage = (page: string, was: string) => (target: string): string | null => {
    const led = names.find(target, was);
    if (!led || !find) return null;
    const there = now(led);
    if (find(target, page) === there) return null;
    // A whole path stays one: shortened, it would be the whole path of a page of that name at the top.
    const folder = target.toLowerCase() === led.toLowerCase() ? null : parentOf(page);
    const near = folder && there.startsWith(`${folder}/`) ? there.slice(folder.length + 1) : null;
    return [near, there].find((said) => said && find(said, page) === there) ?? null;
  };
  const changed: string[] = [], skipped: string[] = [];
  for (const page of new Set([...links, ...lost.keys(), ...parts.keys()])) {
    const read = library.read(page);
    if (!read) continue;
    const parsed = parsePage(read.text);
    const was = parts.get(page);
    const edits = parsed.blocks.flatMap((source): Edit[] => {
      if ((links.has(page) || lost.has(page)) && "content" in source.block) return [
        ...(links.has(page) ? linkEdits(source, parsed.body, from, to, shortName) : []),
        ...[...lost.get(page) ?? []].flatMap((leads) => linkEdits(source, parsed.body, leads, leads, false)),
      ];
      const rows = was === undefined ? null : withRowPages(source.block, parsed.body.slice(source.start, source.end), rowPage(page, was));
      return rows === null ? [] : [{ start: source.start, end: source.end, text: rows }];
    });
    if (!edits.length) continue;
    let body = parsed.body;
    for (const edit of edits.sort((a, b) => b.start - a.start)) body = body.slice(0, edit.start) + edit.text + body.slice(edit.end);
    const text = (parsed.bom ? "\uFEFF" : "") + body;
    const saved = pageWrites(world, library).save(page, read.fp, text);
    if ("left" in saved) { skipped.push(page); continue; }
    // A page of Zirma's that followed a rename is still as Zirma left it.
    if (inZirma(page) && keptRow(world, page)?.fp === read.fp) noteKept(world, page, text, saved.written);
    indexOne(world, library, page);
    recordStep(world, page, "links", { from, to }, { before: read.text, after: text });
    nameIn(world, page, read.text, text, [to, ...lost.get(page) ?? []].flatMap((target) => namesSaid(target, edits.map((edit) => edit.text).join("\n"))));
    changed.push(page);
  }
  return { changed, skipped };
}
