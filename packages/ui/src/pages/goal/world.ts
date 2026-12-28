/** What the user has elsewhere in Zirma, as the parts of goal mode read it: the pages of the notes and what each module
 * hands devices (a goal's next to-do is the todo list's, a link is Links'). Goals.tsx hands it down. */
import { createContext, useContext } from "react";
import type { NotePage } from "@zirma/module-notes/types";

export interface GoalWorld {
  /** How far the home node's log was when all of this was read (StateResponse.cursor): what is done here is in it once it
   * is as far as that (position.ts). Undefined while nothing is read. */
  cursor?: number;
  /** The pages of the notes. */
  pages: readonly NotePage[];
  /** Every module's snapshot as the home node last sent it (StateResponse.modules; modules.ts `snapshotOf`). */
  modules: Readonly<Record<string, unknown>>;
}

export const GoalWorldContext = createContext<GoalWorld>({ pages: [], modules: {} });
export const useGoalWorld = (): GoalWorld => useContext(GoalWorldContext);
