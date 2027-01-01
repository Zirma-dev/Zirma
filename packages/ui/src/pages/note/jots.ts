/** The jots (docs/design/notes-jots.md) as the interface reads them: which page is a day's, what a day is called, the
 * days beside one, and the sheet of a day that has no page yet. Nothing here draws (Jots.tsx does). */
import { dayOf, dayPage, JOTS } from "@zirma/module-notes/day";
import { parsePage, readableBlock } from "@zirma/module-notes/markdown";
import type { NotePage, NotesSnapshot, PageDetail } from "@zirma/module-notes/types";
import { intlLocale, t } from "../../i18n/index.ts";
import { localDate, parseDay } from "../../time.ts";
import type { NotesAddresses } from "./addresses.ts";

/** What the page the days are under is called: by the jots' own name in the user's language while the file has the one
 * Zirma gave it, else as the user named it. */
export function jotsName(jots: string): string {
  const title = jots.slice(jots.lastIndexOf("/") + 1);
  return title === JOTS ? t("notes.jots") : title;
}

/** Whether a page is one of the days: a folder by a day's name, with nothing written in it, is not. */
export const isDayPage = (jots: string | null, page: NotePage): boolean => page.file && dayOf(jots, page.id) !== null;

/** A day in words: "December 30", with its year when that is not this one. */
export function dayName(date: string, today = localDate()): string {
  return parseDay(date).toLocaleDateString(intlLocale(), { month: "long", day: "numeric", ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}
export const weekdayOf = (date: string): string => parseDay(date).toLocaleDateString(intlLocale(), { weekday: "short" });
export const monthOf = (date: string): string => parseDay(date).toLocaleDateString(intlLocale(), { month: "long" });

/** The days before and after one that were written in: a day with nothing is stepped over. */
export function daysBeside(pages: readonly NotePage[], jots: string, date: string): { previous: string | null; next: string | null } {
  let previous: string | null = null, next: string | null = null;
  for (const page of pages) {
    const day = isDayPage(jots, page) ? dayOf(jots, page.id)! : null;
    if (day === null) continue;
    if (day < date && (previous === null || day > previous)) previous = day;
    if (day > date && (next === null || day < next)) next = day;
  }
  return { previous, next };
}

/** A day's words as its line in the contents has them: the blocks run together, a wider space between two. */
export const runTogether = (words: string): string => words.split("\n").map((line) => line.trim()).filter(Boolean).join("\u2002");

/** How many paragraphs of a day the sheet on the first page is given: each is a line at least, and it has room for
 * five lines (Today.tsx). */
const LAST = 5;
/** The last of what a day says, as it reads and without the files put in it. */
export function lastWords(text: string): string[] {
  const words = parsePage(text).blocks.map(({ block }) => {
    const content = "content" in block ? block.content.filter((run) => run.t !== "wiki" || !run.embed) : null;
    return readableBlock(content ? { ...block, content } as typeof block : block).trim();
  });
  return words.filter(Boolean).slice(-LAST);
}

/** When a page that is not there was added: no time at all. */
const UNMADE = -1;
/** The sheet of a day that has no page: blank, and only this window's. Its first words make the page (`savePage`), and
 * until then nobody else sees a thing. Null for an address that is no day of the jots. `seen`: how far the home node's
 * log was. */
export function unmadeDay(snapshot: NotesSnapshot | undefined, seen: number, id: string): PageDetail | null {
  const jots = snapshot?.jots?.under ?? null, date = dayOf(jots, id);
  if (!snapshot || jots === null || date === null) return null;
  return { id: dayPage(jots, date), title: date, parent: jots, file: false, zirma: false, icon: null, first: "", mtime: 0, created: UNMADE, library: snapshot.library.id, text: "", fp: null, seen, mentions: [] };
}
/** Whether a page as it is held here is such a sheet. */
export const isUnmade = (page: Pick<PageDetail, "created">): boolean => page.created === UNMADE;

/** Saves a page's words where they go: the first ones of a day with no page yet to the jots, which make its page, and
 * any others to the page. */
export const savePage = (notes: Pick<NotesAddresses, "save" | "day">, page: PageDetail): NotesAddresses["save"] =>
  (body) => (body.base === null && isUnmade(page) ? notes.day({ library: body.library, date: page.title, text: body.text }) : notes.save(body));
