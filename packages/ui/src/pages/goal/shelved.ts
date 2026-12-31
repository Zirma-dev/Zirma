/** What the shelf is drawn from, and where its rows lead: shared by the page (Shelf.tsx) and its side (ShelfSide.tsx,
 * ShelfTree.tsx). */
import type { GoalSummary } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import type { ItemInfo } from "./names.tsx";
import type { Row } from "./shelfRows.ts";

/** What the shelf has, and to name items by. */
export interface Shelved {
  /** The goals as they stand on the shelf, then those put away. */
  goals: readonly GoalSummary[];
  /** The shelf's rows: which of them are in which group. */
  rows: readonly Row[];
  pages: readonly NotePage[];
  /** The icon chosen for each goal, by its id. */
  icons: ReadonlyMap<string, string>;
  info: ItemInfo;
}
/** Where a press leads. */
export interface ShelfTo {
  goal(goal: GoalSummary): void;
  /** To a view and to a workbench: absent on a phone, which has no two items side by side, so neither is listed there. */
  view?(goal: GoalSummary, address: string): void;
  bench?(goal: GoalSummary, bench: string): void;
}
