/** The to-do in progress, in the top bar while anything of a goal is open, and over a page on a phone (docs/design/desk.md
 * §17.2): its circle ticks it, its name opens the whole list (NextUp.tsx), to go on with another, tick or add one. The
 * user marks it: none in progress, it only says "Next", and nothing is put there for them. Pressed while a page is being
 * written, it leaves the cursor there. */
import { useRef, useState } from "react";
import type { GoalSummary } from "@zirma/module-goals/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { Float } from "./Float.tsx";
import { useNextTodos } from "./goalTodos.ts";
import { NextRows, Tick } from "./NextUp.tsx";

export function NextNow({ goal }: { goal: GoalSummary }) {
  const next = useNextTodos(goal), { doing } = next;
  /** The button that opened the list, while it is open. */
  const [by, setBy] = useState<HTMLElement | null>(null);
  const line = useRef<HTMLDivElement>(null);
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the cursor where it is; its buttons are what is pressed */}
      <div ref={line} className="gl-now" data-k="blue" data-none={doing ? undefined : ""} onMouseDown={(event) => { if (document.activeElement !== document.body) event.preventDefault(); }}>
        {doing && <Tick todo={doing} {...next} />}
        <button type="button" className="gl-now-open" aria-haspopup="dialog" aria-expanded={!!by} aria-label={doing ? t("over.next.now", { title: doing.title }) : undefined} title={doing?.title} onClick={(event) => setBy(by ? null : event.currentTarget)}>
          <span>{doing?.title ?? t("over.next")}</span><Icon name="down" />
        </button>
      </div>
      {by && <Float by={by} under={line.current ?? by} label={t("over.next")} role="dialog" className="gl-next" onClose={() => setBy(null)}><div data-k="blue"><NextRows next={next} onMark={() => setBy(null)} /></div></Float>}
    </>
  );
}
