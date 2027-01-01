/** Today on the notes' first page (docs/design/notes-jots.md §2): a sheet with the date, the last lines written today and
 * the way on. A press anywhere on it opens the day to write in, the cursor on a new line after its last; nothing to
 * name and nothing to choose. The day's words are read while the sheet is there, so the press waits for nothing. */
import { useLayoutEffect, useMemo, useRef } from "react";
import { dayPage } from "@zirma/module-notes/day";
import type { NotePage } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { useNow } from "../../shell/useNow.ts";
import { localDate } from "../../time.ts";
import { dayName, jotsName, lastWords, weekdayOf } from "./jots.ts";
import { PageGlyph } from "./pageIcons.tsx";
import { Kinds } from "./Recent.tsx";
import { useDayHeld } from "./useDayHeld.ts";
import type { OpenPage } from "./useOpenPage.ts";
import "./jots.css";

/** How many lines of the day are shown, counted from its end. */
const LINES = 5;

/** The last lines of `words`: what has no room goes out at the top, a whole line at a time. */
function LastLines({ words }: { words: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = box.current!;
    const fit = () => {
      const line = Number.parseFloat(getComputedStyle(at).lineHeight), gap = Number.parseFloat(getComputedStyle(at).rowGap);
      let room = LINES, height = 0, cut = false;
      for (const one of [...at.children].reverse() as HTMLElement[]) {
        const lines = Math.round(one.offsetHeight / line), shown = Math.min(lines, room);
        if (shown) height += shown * line + (height ? gap : 0);
        room -= shown;
        cut ||= shown < lines;
      }
      at.style.maxHeight = `${height}px`;
      at.toggleAttribute("data-cut", cut);
    };
    fit();
    const widths = new ResizeObserver(fit);
    widths.observe(at.parentElement!);
    return () => widths.disconnect();
  }, [words]);
  return <div ref={box} className="nt-today-words">{words.map((one, i) => <p key={i}>{one}</p>)}</div>;
}

export function Today({ pages, under, jots, icon, asLeft, onWrite, onJots }: {
  pages: readonly NotePage[];
  /** The page a day written now goes under, there yet or not; and the jots' page once there is one. */
  under: string; jots: string | null;
  /** The jots' page's icon. */
  icon: string | null;
  /** A day just written in here says that, before it is read again (useOpenPage.ts). */
  asLeft: OpenPage["asLeft"];
  onWrite(date: string): void;
  /** To the contents. */
  onJots(): void;
}) {
  const date = localDate(useNow(60_000));
  const { page, words: found } = useDayHeld(pages, under, date), read = asLeft(dayPage(under, date), found);
  // Until they are read, the first of them, which the list has: a day of one paragraph is as tall then as it will be.
  const first = page?.first ?? "";
  const words = useMemo(() => (read ? lastWords(read.text) : first ? [first] : []), [read, first]);
  const on = words.length > 0 || !!page?.materials;
  return (
    <section className="nt-today" data-k="yellow">
      {/* The whole sheet is the button: under the words, with the way to the contents over it. */}
      <button type="button" className="nt-today-open" onClick={() => onWrite(date)} aria-label={`${dayName(date)}, ${t(on ? "notes.jots.on" : "notes.jots.start")}`} />
      <div className="nt-today-head">
        <h2>{dayName(date)}<span>{weekdayOf(date)}</span></h2>
        {jots !== null && <button type="button" className="nt-today-jots" onClick={onJots}><PageGlyph name={icon} size={16} />{jotsName(jots)}<Icon name="forward" /></button>}
      </div>
      {words.length > 0 ? <LastLines words={words} /> : page?.materials && <Kinds of={page.materials} />}
      <p className="nt-today-on">{t(on ? "notes.jots.on" : "notes.jots.start")}</p>
    </section>
  );
}
