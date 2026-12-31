/** What a goal's folder and its pages are called on disk: in English, whatever language the user reads Zirma in
 * (docs/design/goals-before-merge.md §1.1). The interface has its own words for them, in both languages; a page's path
 * is also its id, so it is kept in the database and in links, and is one name there. The goal's own name is the user's. */

/** `overview` is the page a goal opens on (bench-page.ts); `now` is the note Zirma keeps (tidy.ts). */
export const KINDS = ["goal", "picture", "route", "now", "overview"] as const;
export type Kind = (typeof KINDS)[number];

/** What the interface calls a goal, which is what the user says. A model that is not told takes "this 主题", asked on a
 * page, for the subject of that page. */
export const CALLED = "The app calls a goal a folder, in Chinese 主题: “this folder” or “这个主题”, said from the Goals page, is the goal that is open, not the page open in it or what that page is about. “This workbench” or “这个工作台” said there means the goal too when something is to be put in it: a workbench is only a name for two things the user has side by side.";

/** The folder the goals' folders are in. */
export const ROOT = "Goals";
export const NAMES: Readonly<Record<Kind, string>> = { goal: "Goal", picture: "Big picture", route: "Plan", now: "Now", overview: "Overview" };
/** The heading in the goal's file under which the user says why. */
export const WHY = "Why I want it";
/** The page of a bench with no name, or with one no file can have. */
export const UNNAMED = "Workbench";

/** The names Zirma gave before 2026-12-26, when it named them in the user's language and the overview after the
 * workbenches. Data, not words of the interface: pages not renamed yet (old-names.ts), or put back from the trash or a
 * backup, are still read by them; and the folder `OLD_ROOT` keeps its name, with the goals in it. */
export const OLD_ROOT = "目标";
export const OLD_NAMES: Readonly<Record<Kind, readonly string[]>> = {
  goal: ["目标"], picture: ["世界观"], route: ["计划", "路线", "Route"], now: ["近况"], overview: ["工作台", "Workbench"],
};
export const OLD_UNNAMED = "工作台";

/** Every id a goal's page of a kind may have by its name alone. The old names come first: where a folder has a page by
 * one and another by the name of today, the second is the user's own. Nothing is read. */
export const pageIds = (folder: string, kind: Kind): string[] => [...OLD_NAMES[kind], NAMES[kind]].map((name) => `${folder}/${name}`);
