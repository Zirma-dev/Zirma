/** The pages of goals that still have the names Zirma gave before 2026-12-26 (names.ts) get the names of today, once
 * each (docs/design/goals-before-merge.md §1.1). The notes' own rename does it, so the pages under a page, its history,
 * the links to it and the conversations about it follow. The folder all goals are in keeps its name: a link that says a
 * page's whole path does not follow yet when a folder above that page is renamed (modules/notes relink.ts). */
import { existsSync } from "node:fs";
import { ASSISTANT_ACTOR, orElse, type World } from "@zirma/module-kit";
import type { Library, NotesPages } from "@zirma/module-notes";
import { titleOf } from "./bench-page.ts";
import { findPage, goalPages, indexGoals, noteIn } from "./domain.ts";
import { KINDS, NAMES, OLD_NAMES } from "./names.ts";

const taken = (library: Library, page: string) => existsSync(library.file(page)) || existsSync(library.folder(page));

/** Renames what is still to be renamed (`goal_old_names`): a goal at a time, all of its pages or none.
 * Where the user has a page of their own by the new name, the old one stays. A goal that fails has its turn at the next
 * start. */
export function renameOld(world: World, notes: NotesPages): void {
  const due = world.db.prepare("SELECT goal FROM goal_old_names").all().map((row) => row.goal as string);
  // A notes folder that is away (a drive not connected) keeps its turn.
  if (!due.length || !notes.library(world).library.exists()) return;
  // As the folders are now: which page is which was not all in the index before.
  indexGoals(world, notes);
  for (const goal of due) {
    orElse(`goals: give the pages of ${goal} the names of today`, () => world.tx((db) => {
      if (db.prepare("SELECT 1 FROM goal_goals WHERE id = ?").get(goal)) rename(world, notes, goal);
      db.prepare("DELETE FROM goal_old_names WHERE goal = ?").run(goal);
    }), undefined);
  }
  indexGoals(world, notes);
}

/** Where the index keeps which page is which. Zirma's note is in none: it says itself that it is one. */
const COLUMN = { goal: "goal_page", picture: "picture_page", route: "route_page", overview: "overview_page" } as const;

function rename(world: World, notes: NotesPages, goal: string): void {
  const { library } = notes.library(world), pages = goalPages(world, goal), { folder } = pages;
  for (const kind of KINDS) {
    const page = (kind === "now" ? noteIn(library, folder) : findPage(library, pages, kind))?.id;
    if (!page || !OLD_NAMES[kind].includes(titleOf(page)) || taken(library, `${folder}/${NAMES[kind]}`)) continue;
    const { id } = notes.move(world, { id: page, title: NAMES[kind], by: ASSISTANT_ACTOR });
    // The index goes with it. Read by name alone, a page of the user's by another of the old names would be taken for
    // the goal's.
    if (kind !== "now") world.db.prepare(`UPDATE goal_goals SET ${COLUMN[kind]} = ? WHERE id = ?`).run(id, goal);
  }
}
