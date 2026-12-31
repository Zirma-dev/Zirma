/** Which pages of the notes a place lists, and which a link can name. A goal's folder has its own place (Goals), so the
 * notes' page leaves its pages out; a goal's lists hold its folder's pages alone. The pages a folder is opened on (its
 * overview, its workbenches: `covers`) are in no list and no link offers them. The jots' days have a list of their own, the
 * contents on the jots' page (Jots.tsx), and are in no other: a page a day would soon be all there is in Recent. Every
 * page can still be opened and linked: what is found by its name is looked for among all of them. */
import { useMemo } from "react";
import type { NotePage } from "@zirma/module-notes/types";
import { isDayPage } from "./jots.ts";

/** What the notes' page knows of goals (page.tsx; absent without Goals). */
export interface NotesGoals {
  /** The pages in goals' folders, which the notes do not list, and the covers among them (modules.ts `pagesOfGoals`). */
  hidden: ReadonlySet<string>;
  covers: ReadonlySet<string>;
  /** The goal a page is in, and the way there: a page opened here all the same (by its address) says whose it is. */
  of(page: string): { name: string; open(): void } | null;
  /** The goals a page can be put into. */
  list: readonly GoalFolder[];
}
export interface GoalFolder { id: string; name: string; folder: string }

const NONE: ReadonlySet<string> = new Set();

export interface Listed {
  /** The pages listed here: the tree, Recent, the pages under a page and beside it. */
  shown: NotePage[];
  /** The pages a link can name as it is typed. */
  linkable: NotePage[];
}

/** `folder`: only the pages in it; none: every page but the `hidden`. */
export function useListed(pages: NotePage[], { hidden = NONE, covers = NONE, jots = null, folder }: { hidden?: ReadonlySet<string>; covers?: ReadonlySet<string>; jots?: string | null; folder?: string }): Listed {
  const linkable = useMemo(() => (covers.size ? pages.filter((page) => !covers.has(page.id)) : pages), [pages, covers]);
  const shown = useMemo(() => {
    if (folder !== undefined) return linkable.filter((page) => page.id.startsWith(`${folder}/`));
    return hidden.size || jots !== null ? pages.filter((page) => !hidden.has(page.id) && !isDayPage(jots, page)) : pages;
  }, [pages, linkable, hidden, jots, folder]);
  return { shown, linkable };
}
