/** What of a goal a model is told (docs/design/google-mcp.md §3). A goal is there for every model, by the name of its
 * folder. What is in it is told by itself: the line on what it is for, a to-do, a link, a page, an automation, each only
 * when Zirma did not write it knowing something of a guarded account, or where that may be told (core `mayTell`). So one
 * to-do made from an email does not take the goal away from the model the user chose. */
import { inSight, mayTell, mayTellChat, ownWords, tellable, theOneTold, wordsIn, type World } from "@zirma/module-kit";
import { itemRefs } from "./bench-page.ts";
import { listGoals } from "./domain.ts";
import { findGoal, handsOf, type GoalTodos } from "./hands.ts";
import { MAIN_THREAD, type BenchItem, type GoalHands, type GoalSummary } from "./types.ts";

/** What a page of the notes says: its words, what it has of other things, and the names in its path. */
export const pageRefs = (id: string): string[] => wordsIn(`note:${id}`);
/** The same without the other things, for who asks of each of them by itself. */
export const ownRefs = (id: string): string[] => ownWords(`note:${id}`);
/** Whether a model is told of a page, its words and its name. */
export const pageTold = (world: World, id: string): boolean => mayTell(world, ...pageRefs(id));

const nameRefs = (goal: GoalSummary): string[] => ownRefs(goal.folder);
/** The goals there are for who is being told. */
export const goalsSeen = (world: World): GoalSummary[] => inSight(world, listGoals(world), nameRefs);
/** The goal a model names, by its id or by part of its name. */
export const goalNamed = (world: World, ref: string): GoalSummary => theOneTold(world, listGoals(world), nameRefs, "goals", (among) => findGoal(world, ref, among));

/** Whether what a goal's own file says of it may be told: what it is for, why, and by when. */
export const fileTold = (world: World, goal: GoalSummary): boolean => mayTell(world, ...ownWords(`goal:${goal.id}`), ...ownRefs(goal.page));
/** What stands for it where it may not be. */
export const UNTOLD = "(not shown to you: you wrote it knowing something of the user's Google account)";
/** A goal as a model is told of it. */
export const goalTold = (world: World, goal: GoalSummary): GoalSummary => (!goal.sentence && !goal.deadline || fileTold(world, goal) ? goal : { ...goal, sentence: UNTOLD, deadline: null });

/** Whether a model is told of an item of a goal's lists, by its name. */
export const itemTold = (world: World, item: BenchItem): boolean => (item.kind === "chat" ? item.id === MAIN_THREAD || mayTellChat(world, item.id) : mayTell(world, ...itemRefs(item)));

/** A goal's work as a model is told it, and how much of it is left out. */
export function handsTold(world: World, todos: GoalTodos | undefined, goal: string, today?: string): { hands: GoalHands; left: number } {
  const hands = handsOf(world, todos, goal, today), from = new Map((todos?.(world) ?? []).map((todo) => [`todo:${todo.id}`, todo.from ?? []]));
  const refsOf = (one: { ref: string }) => [one.ref, ...(from.get(one.ref) ?? [])];
  const mine = tellable(world, hands.mine, refsOf), others = tellable(world, hands.others, refsOf), zirma = tellable(world, hands.zirma, refsOf);
  return { hands: { ...hands, mine: mine.told, others: others.told, zirma: zirma.told }, left: mine.left + others.left + zirma.left };
}
