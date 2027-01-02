/** "Next" on a goal's overview (docs/design/desk.md §17.2): the to-dos put on the goal, the todo list's own, so one
 * ticked, marked or added here is so there. A row has two parts: its circle ticks it, its name makes it the one in
 * progress, which stands first and is in the top bar wherever else one goes (NextNow.tsx lists these rows too). At most
 * five on the overview, the rest behind "3 more", unfolded in place. What waits on someone else is not here. A day the
 * user gave one is said after it, quietly, and stays as quiet once it has passed. */
import { useState, type FormEvent } from "react";
import type { GoalSummary } from "@zirma/module-goals/types";
import { t } from "../../i18n/index.ts";
import { CheckMark } from "../../shell/CheckMark.tsx";
import { Icon } from "../../shell/icons.tsx";
import { ReadFailed } from "../../shell/ReadFailed.tsx";
import { useAct } from "../../shell/Tell.tsx";
import { dueWord, useNextTodos, type NextTodo, type NextTodos } from "./goalTodos.ts";
import "./next.css";

/** How many show on the overview before the rest is unfolded. */
const SHOWN = 5;

export function NextUp({ goal }: { goal: GoalSummary }) {
  return (
    <section data-k="blue" aria-label={t("over.next")}>
      <h2 className="ov-h">{t("over.next")}</h2>
      <NextRows next={useNextTodos(goal)} most={SHOWN} />
    </section>
  );
}

/** The circle that ticks one. */
export const Tick = ({ todo, ticked, tick }: { todo: NextTodo } & Pick<NextTodos, "ticked" | "tick">) => (
  <button type="button" className="ov-tick" role="checkbox" aria-checked={ticked.has(todo.id)} disabled={ticked.has(todo.id)} aria-label={t("todo.check", { title: todo.title })} onClick={() => tick(todo)}>
    <span className="check" aria-hidden="true" aria-checked={ticked.has(todo.id)} data-pop={ticked.has(todo.id) || undefined}><CheckMark /></span>
  </button>
);

/** The rows, and the line to add one. `most`: how many show before the rest is unfolded; all when left out. `onMark`: one
 * was made the one in progress, or is no more. */
export function NextRows({ next, most = Infinity, onMark }: { next: NextTodos; most?: number; onMark?(): void }) {
  const act = useAct(), { mine, ticked } = next;
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState("");
  /** Said here, until the list has them. */
  const [coming, setComing] = useState<readonly string[]>([]);

  const add = act(async (title: string) => {
    setComing((was) => [...was, title]);
    try {
      await next.add(title);
      setAll(true);
      await next.again();
    } catch (error) { setSaid((now) => now || title); throw error; } finally { setComing((was) => was.toSpliced(was.indexOf(title), 1)); }
  });
  const submit = (event: FormEvent) => { event.preventDefault(); const title = said.trim(); if (title) { setSaid(""); void add(title); } };

  const more = (mine?.length ?? 0) - most;
  return (
    <>
      {next.failed ? <ReadFailed error={next.failed} retry={() => void next.again()} /> : null}
      {(all ? mine : mine?.slice(0, most))?.map((todo) => (
        <div key={todo.id} className="ov-todo" data-ticked={ticked.has(todo.id) || undefined}>
          <Tick todo={todo} {...next} />
          <button type="button" className="ov-todo-main" aria-pressed={todo.doing} disabled={ticked.has(todo.id)} title={t(todo.doing ? "over.next.unmark" : "over.next.mark")} onClick={() => { next.mark(todo); onMark?.(); }}>
            <span>{todo.title}</span>
            {todo.doing && <small className="ov-doing">{t("todo.doing")}</small>}
            {todo.due && <small>{dueWord(todo.due, next.today)}</small>}
          </button>
        </div>
      ))}
      {coming.map((title, nth) => <div key={`${nth}/${title}`} className="ov-todo"><span className="ov-tick"><span className="check" aria-hidden="true" /></span><span className="ov-todo-main"><span>{title}</span></span></div>)}
      {!all && more > 0 && <button type="button" className="ov-more-line" onClick={() => setAll(true)}>{t("over.next.more", { n: more })}</button>}
      {mine && (
        <form className="ov-todo ov-todo-add" onSubmit={submit}><span className="ov-tick"><Icon name="plus" /></span>
          <input value={said} maxLength={500} placeholder={t("over.next.add")} aria-label={t("over.next.add")} autoComplete="off" onChange={(event) => setSaid(event.target.value)} />
        </form>
      )}
    </>
  );
}
