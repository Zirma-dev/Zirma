/** A goal's to-dos, as its overview and its top bar both show them (NextUp.tsx, NextNow.tsx): they are the todo list's own,
 * put on the goal. Ticking one, marking the one in progress, adding one, and how a day is said. */
import { useRef, useState } from "react";
import type { GoalHands, GoalSummary } from "@zirma/module-goals/types";
import { readValue, writeValue } from "./deviceStore.ts";
import { newRequestId } from "../../api.ts";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { snapshotOf } from "../../modules.ts";
import { checkSeen } from "../../shell/CheckMark.tsx";
import { useAct, useTell } from "../../shell/Tell.tsx";
import { useHands } from "./lists.ts";
import { useGoalWorld } from "./world.ts";

/** One of the user's own to-dos on a goal. */
export type NextTodo = GoalHands["mine"][number];
export interface NextTodos {
  /** The open ones, the one in progress first; undefined until they are read. */
  mine: readonly NextTodo[] | undefined;
  /** The one in progress; null while none is. */
  doing: NextTodo | null;
  /** Why they could not be read, with the way to try again. */
  failed: unknown;
  again(): Promise<unknown>;
  /** The user's own day; null while it is not known. */
  today: string | null;
  /** Ticked here, and not gone from the list yet. */
  ticked: ReadonlySet<string>;
  tick(todo: NextTodo): void;
  /** Makes it the one in progress; pressed on that one, none is. */
  mark(todo: NextTodo): void;
  add(title: string): Promise<void>;
}
export function useNextTodos(goal: GoalSummary): NextTodos {
  const today = snapshotOf(useGoalWorld(), "todo")?.today ?? null;
  const { data, failed, again } = useHands(goal.id);
  const { ticked, tick } = useTick(again), { marked, mark } = useMark(goal, again), add = useAddTodo(goal.id, goal.library);
  const mine = data && marked ? data.mine.map((one) => ({ ...one, doing: one.id === marked.id ? marked.doing : one.doing && !marked.doing })) : data?.mine;
  return { mine, doing: mine?.find((one) => one.doing) ?? null, failed: data ? null : failed, again, today, ticked, tick, mark, add };
}

/** A due day beside a to-do: today, tomorrow, else the date. `today`: the user's own day, null while it is not known. */
export function dueWord(due: string, today: string | null): string {
  const days = today === null ? null : Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days === 0 ? t("todo.today") : days === 1 ? t("todo.tomorrow") : `${Number(due.slice(5, 7))}/${Number(due.slice(8))}`;
}

/** Ticking a to-do off, and which are ticked here before the home node answers, so the check draws at once. */
function useTick(again: () => Promise<unknown>): Pick<NextTodos, "ticked" | "tick"> {
  const api = useClient(), act = useAct(), tell = useTell();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tick = act(async (todo: NextTodo) => {
    setTicked((was) => new Set(was).add(todo.id));
    const untick = () => setTicked((was) => { const next = new Set(was); next.delete(todo.id); return next; });
    // The check's answer plays out before the list is read again and the to-do leaves it.
    const seen = checkSeen();
    try { await api.op("todo.complete", { id: todo.id }); } catch (error) { untick(); throw error; }
    await seen;
    await again();
    untick();
    tell.say({
      text: t("bench.todos.done", { title: todo.title }),
      undo: act(async () => { await api.op("todo.update", { id: todo.id, patch: { status: todo.doing ? "doing" : "todo" } }); await again(); }),
    });
  });
  return { ticked, tick: (todo) => void tick(todo) };
}

/** Marking the one in progress, and what was marked here before the list says so too. Pressed again meanwhile, the last
 * press is what shows. */
function useMark(goal: GoalSummary, again: () => Promise<unknown>): { marked: { id: string; doing: boolean } | null; mark: NextTodos["mark"] } {
  const api = useClient(), act = useAct();
  const [marked, setMarked] = useState<{ id: string; doing: boolean } | null>(null), presses = useRef(0);
  const mark = act(async ({ id, doing }: NextTodo) => {
    const press = ++presses.current;
    setMarked({ id, doing: !doing });
    try {
      await api.op("goal.todo_mark", { id: goal.id, library: goal.library, todo: id, doing: !doing });
      await again();
    } finally { if (press === presses.current) setMarked(null); }
  });
  return { marked, mark: (todo) => void mark(todo) };
}

/** A to-do sent whose answer has not come, and the request it went as. */
interface Sent { title: string; requestId: string }
const sentOf = (key: string): Sent[] => { const kept = readValue(key); return Array.isArray(kept) ? kept as Sent[] : []; };
/** The requests this window is still waiting on. The same words said meanwhile are another to-do, not a second try. */
const out = new Set<string>();

/** Adding a to-do to a goal. Its request is stored before it goes, so the same words said again after its answer was
 * lost, also after a reload, go as the same request and the list has them once. Other words let go of what was lost. */
function useAddTodo(goal: string, library?: string): (title: string) => Promise<void> {
  const api = useClient();
  return async (title) => {
    const key = `zirma.goalTodo.v1.${library ?? ""}.${goal}`, sent = sentOf(key);
    const lost = sent.find((one) => one.title === title && !out.has(one.requestId));
    const requestId = lost?.requestId ?? newRequestId();
    if (!lost) writeValue(key, [...sent.filter((one) => out.has(one.requestId)), { title, requestId }]);
    out.add(requestId);
    try {
      await api.op("goal.todo_add", { id: goal, library, title }, requestId);
      const left = sentOf(key).filter((one) => one.requestId !== requestId);
      writeValue(key, left.length ? left : null);
    } finally { out.delete(requestId); }
  };
}
