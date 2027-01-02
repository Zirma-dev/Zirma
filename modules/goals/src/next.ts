/** What came of talking a goal over that is to be done (docs/design/desk.md §17.3): a short list Zirma proposes in the
 * main thread, under the turn that wrote it. Nothing is on the user's list until they say yes, and they leave out what
 * they do not want first; those kept go on the todo list and on the goal, and can be taken back together. */
import { eventsAbout, newId, proposeChange, recordDomainEvent, Refused, wholeOf, withdrawProposals, type World } from "@zirma/module-kit";
import { NEXT_OP, type Lang } from "./domain.ts";
import { attachPart, handsOf, type GoalTodos } from "./hands.ts";
import { handsTold } from "./told.ts";
import type { GoalSummary } from "./types.ts";

/** The most a list has: it is what comes next, not a plan. */
export const NEXT_MAX = 12;
const KEY = "goal-next:";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface NextTodo { title: string; due?: string; at?: string }
/** The todo list, as far as the goals write to it: the home node hands it in, as it hands in what they read. */
export interface GoalTodoList {
  add(world: World, todo: NextTodo): { id: string };
  /** In progress, or back to not started. */
  mark(world: World, id: string, status: "doing" | "todo"): void;
  /** Takes off one that was put on a moment ago. */
  remove(world: World, id: string): void;
}

const TITLE: Record<Lang, (n: number) => string> = { zh: (n) => `放进接下来的 ${n} 件`, en: (n) => (n === 1 ? "One for next up" : `${n} for next up`) };
const plain = (title: string) => title.toLowerCase().replace(/[\s\p{P}]+/gu, "");

/** Proposes a list, in the place of one still waiting. Answers what the model reads back. */
export function proposeNext(world: World, todos: GoalTodos | undefined, lang: Lang, goal: GoalSummary, said: readonly NextTodo[]): string {
  const { hands } = handsTold(world, todos, goal.id), there = new Set([...hands.mine, ...hands.others].map((one) => plain(one.title)));
  const steps = new Map<string, NextTodo>();
  for (const { title, due, at } of said) {
    const name = title.replace(/\s+/g, " ").trim();
    if (name && !there.has(plain(name)) && !steps.has(plain(name))) steps.set(plain(name), { title: name, ...(due ? { due, ...(at ? { at } : {}) } : {}) });
  }
  const list = [...steps.values()].slice(0, NEXT_MAX);
  if (!list.length) return "Not proposed: the goal has all of these already.";
  withdrawProposals(world, `${KEY}${goal.id}:`, [NEXT_OP]);
  const mark = newId();
  const made = proposeChange(world, {
    title: TITLE[lang](list.length), summary: "",
    steps: list.map((todo) => ({ op: NEXT_OP, input: { id: goal.id, library: goal.library, mark, ...todo }, preview: todo.title })),
    // Each list is its own: the user may say no to one and be shown the same thing again when they ask.
    key: `${KEY}${goal.id}:${mark}`, ttlMs: TTL_MS, quiet: true,
  });
  if (!made.ok) return "Not proposed.";
  return `Shown under your reply, ${list.length}, for the user to put on their list or not. Nothing is on it yet. Do not list them again: say in a few words what they are.`;
}

const listRef = (mark: string) => `goal-next:${mark}`;

/** Both manual entry and an accepted proposal create and place a todo in the same transaction. */
export function addNext(world: World, todos: GoalTodos | undefined, list: GoalTodoList | undefined, input: { id: string; mark?: string } & NextTodo): { todo: string } {
  if (!list) throw new Refused("state", "There is no todo list here");
  return world.tx(() => {
    const { id: todo } = list.add(world, { title: input.title, ...(input.due ? { due: input.due, ...(input.at ? { at: input.at } : {}) } : {}) });
    attachPart(world, todos, input.id, `todo:${todo}`);
    if (input.mark) recordDomainEvent(world, { kind: "goal.next_added", sameWords: true, subject: listRef(input.mark), payload: { goal: input.id, todo } });
    return { todo };
  });
}

/** Marks one of a goal's to-dos as the one in progress, or takes its mark off (docs/design/desk.md §17.2). The user has one
 * in progress in a goal: marking it takes the mark off any other there, in the same transaction. */
export function markNext(world: World, todos: GoalTodos | undefined, list: GoalTodoList | undefined, { id, todo, doing }: { id: string; todo: string; doing: boolean }): { doing: string | null } {
  if (!list) throw new Refused("state", "There is no todo list here");
  return world.tx(() => {
    const { mine } = handsOf(world, todos, id);
    if (!mine.some((one) => one.id === todo)) throw new Refused("missing", "Not one of the goal's open todos");
    const after = new Map(mine.map((one) => [one.id, one.id === todo ? doing : one.doing && !doing]));
    for (const one of mine) if (after.get(one.id) !== one.doing) list.mark(world, one.id, one.doing ? "todo" : "doing");
    return { doing: mine.find((one) => after.get(one.id))?.id ?? null };
  });
}

/** The creation receipt follows both writes. Any later event on the todo (including a move and back)
 * means that the original proposal no longer owns it. */
export function takeNext(world: World, todos: GoalTodos | undefined, list: GoalTodoList | undefined, mark: string): { taken: number; kept: number } {
  if (!list) throw new Refused("state", "There is no todo list here");
  return world.tx(() => {
    const open = new Set((todos?.(world) ?? []).filter((todo) => !todo.done && !todo.archivedAt).map((todo) => todo.id));
    const subject = listRef(mark);
    const events = eventsAbout(world, { after: 0, subjects: [subject] });
    const previous = events.find((event) => event.kind === "goal.next_taken");
    if (previous) return { taken: 0, kept: Number(previous.payload.kept) };
    const added = events.filter((event) => event.kind === "goal.next_added");
    let taken = 0;
    for (const event of added) {
      const id = String(event.payload.todo), part = `todo:${id}`;
      if (!open.has(id) || wholeOf(world, part) !== `goal:${event.payload.goal}`) continue;
      if (eventsAbout(world, { after: event.seq, subjects: [part], limit: 1 }).length) continue;
      list.remove(world, id);
      taken++;
    }
    const answer = { taken, kept: added.length - taken };
    if (added.length) recordDomainEvent(world, { kind: "goal.next_taken", sameWords: true, subject, payload: answer });
    return answer;
  });
}

/** A to-do the user told outright, which a turn put on the list itself: taken back from the line under that turn. Only
 * while nothing but that turn has touched it: changed, finished or put on another goal since, it is the user's as it is
 * now, and stays. Answers whether it was taken off. */
export function takeTold(world: World, todos: GoalTodos | undefined, list: GoalTodoList | undefined, { todo, run }: { todo: string; run: string }): { taken: boolean } {
  if (!list) throw new Refused("state", "There is no todo list here");
  return world.tx(() => {
    if (!todos?.(world).some((one) => one.id === todo)) return { taken: false };
    const events = eventsAbout(world, { after: 0, subjects: [`todo:${todo}`], limit: 500 });
    if (events[0]?.kind !== "todo.added" || events.some((event) => event.runId !== run)) return { taken: false };
    list.remove(world, todo);
    return { taken: true };
  });
}
