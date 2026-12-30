/** What a goal's list of to-dos needs (NextUp.tsx): they are the todo list's own, put on the goal. Ticking one, adding
 * one, and how its day is said. */
import { useState } from "react";
import { readValue, writeValue } from "./deviceStore.ts";
import { newRequestId } from "../../api.ts";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { checkSeen } from "../../shell/CheckMark.tsx";
import { useAct, useTell } from "../../shell/Tell.tsx";

/** A due day beside a to-do: today, tomorrow, else the date. `today`: the user's own day, null while it is not known. */
export function dueWord(due: string, today: string | null): string {
  const days = today === null ? null : Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days === 0 ? t("todo.today") : days === 1 ? t("todo.tomorrow") : `${Number(due.slice(5, 7))}/${Number(due.slice(8))}`;
}

/** Ticking a to-do off, and which are ticked here before the home node answers, so the check draws at once. */
export function useTick(again: () => Promise<unknown>): { ticked: ReadonlySet<string>; tick(todo: { id: string; title: string }): void } {
  const api = useClient(), act = useAct(), tell = useTell();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tick = act(async (todo: { id: string; title: string }) => {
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
      undo: act(async () => { await api.op("todo.update", { id: todo.id, patch: { done: false } }); await again(); }),
    });
  });
  return { ticked, tick: (todo) => void tick(todo) };
}

/** A to-do sent whose answer has not come, and the request it went as. */
interface Sent { title: string; requestId: string }
const sentOf = (key: string): Sent[] => { const kept = readValue(key); return Array.isArray(kept) ? kept as Sent[] : []; };
/** The requests this window is still waiting on. The same words said meanwhile are another to-do, not a second try. */
const out = new Set<string>();

/** Adding a to-do to a goal. Its request is stored before it goes, so the same words said again after its answer was
 * lost, also after a reload, go as the same request and the list has them once. Other words let go of what was lost. */
export function useAddTodo(goal: string, library?: string): (title: string) => Promise<void> {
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
