/** The jots' contents (docs/design/notes-jots.md §3), under what the jots' page itself says: by month, the newest first, a
 * line a day, with the date and the first of its words. Read a part at a time as it is scrolled to, so years of days cost
 * no more than the ones looked at. And the ways to write a day: today, or another one picked by its date. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JotDay, JotDays, NotePage } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { query } from "../../reads.ts";
import { Icon } from "../../shell/icons.tsx";
import { ReadFailed } from "../../shell/ReadFailed.tsx";
import { useNow } from "../../shell/useNow.ts";
import { addDays, localDate } from "../../time.ts";
import { useRead } from "../../useRead.ts";
import { dayName, monthOf, runTogether, weekdayOf } from "./jots.ts";
import { Kinds } from "./Recent.tsx";
import { useDayHeld } from "./useDayHeld.ts";
import "./jots.css";

/** How far under the page's foot the next days are read already, in pixels. */
const AHEAD = 800;
/** What the bar, or a phone's dock, covers of the page's foot, in pixels. */
const DOCK = 120;

interface PartProps {
  /** The last day above: the days here are before it. Null for the first ones. */
  after: string | null;
  /** The day the user came back from: read as far as it, and brought into view. */
  from: string | null;
  today: string;
  onOpen(id: string): void;
}

/** Some of the days, and the next of them once they are nearly in sight. */
function Part({ after, from, today, onOpen }: PartProps) {
  const read = useRead<JotDays>(query("note.days", after === null ? {} : { before: after }));
  // A day written on another device moves where each part begins: what was shown stays until its days are read again.
  const [shown, setShown] = useState(read.data);
  if (read.data && read.data !== shown) setShown(read.data);
  const days = (read.data ?? shown)?.days ?? [], last = days.at(-1)?.date ?? null;
  const more = !!(read.data ?? shown)?.more && last !== null;
  const [near, setNear] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const foot = end.current;
    if (!foot || near) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some((one) => one.isIntersecting)) setNear(true); }, { root: foot.closest(".nt-scroll"), rootMargin: `${AHEAD}px` });
    watch.observe(foot);
    return () => watch.disconnect();
  }, [near, more]);
  if (read.failed && !shown) return <ReadFailed error={read.failed} retry={() => void read.again()} />;
  if (!read.data && !shown) return null;
  if (after === null && !days.length) return <p className="nt-jots-none">{t("notes.jots.none")}</p>;
  return <>
    {days.map((day, i) => <Line key={day.date} day={day} above={i ? days[i - 1].date : after} today={today} back={day.date === from} onOpen={onOpen} />)}
    {more && (near || (from !== null && from < last) ? <Part after={last} from={from} today={today} onOpen={onOpen} /> : <div ref={end} />)}
  </>;
}

/** One day, under its month when it is the month's first here, and with the year beside that when it is the year's. */
function Line({ day, above, today, back, onOpen }: { day: JotDay; above: string | null; today: string; back: boolean; onOpen(id: string): void }) {
  const { date } = day, words = runTogether(day.words);
  const line = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const row = line.current;
    if (!back || !row) return;
    // One in sight from the top stays there, under the page's name. Told by the window's height and not by the page's: a
    // phone's keyboard may be going down still, and for that moment leaves the page a strip of it.
    const scroller = row.closest(".nt-scroll")!;
    if (row.getBoundingClientRect().bottom + scroller.scrollTop > document.documentElement.clientHeight - DOCK) row.scrollIntoView({ block: "center" });
  }, [back]);
  return <>
    {date.slice(0, 7) !== above?.slice(0, 7) && <h3 className="nt-jots-month">{monthOf(date)}{date.slice(0, 4) !== above?.slice(0, 4) && <span>{date.slice(0, 4)}</span>}</h3>}
    <button type="button" ref={line} className="nt-jot" onClick={() => onOpen(day.id)} aria-label={`${dayName(date, today)} ${words}`.trim()}>
      <time dateTime={date}>{Number(date.slice(8))}<small>{date === today ? t("notes.day.today") : weekdayOf(date)}</small></time>
      {words ? <span className="nt-jot-words">{words}</span> : day.materials && <Kinds of={day.materials} />}
    </button>
  </>;
}

export function JotsContents({ from, onOpen }: {
  /** The day open before this page was: its line is where the user left off. */
  from: string | null;
  onOpen(id: string): void;
}) {
  const today = localDate(useNow(60_000));
  // As it was when the contents opened: once brought into view, the user scrolls on from there.
  const [back] = useState(from);
  return <section className="nt-jots" aria-label={t("notes.jots.days")}><Part after={null} from={back} today={today} onOpen={onOpen} /></section>;
}

/** What a day's page is called at its top: its date. The file's name is the date too, so it is no field to rename. */
export function DayTitle({ date }: { date: string }) {
  return <h1 className="nt-title-static nt-day-title">{dayName(date)}<span>{weekdayOf(date)}</span></h1>;
}

/** Where a day is written: the pages there are, the one the days are under, and the way to a day. */
export interface WriteIn { pages: readonly NotePage[]; under: string; write(date: string): void }

/** Beside the jots' name: today, to write in. */
export function WriteToday({ pages, under, write }: WriteIn) {
  const today = localDate(useNow(60_000));
  useDayHeld(pages, under, today);
  return <button type="button" className="nt-btn nt-jots-today" onClick={() => write(today)}><Icon name="write" />{t("notes.jots.today")}</button>;
}

/** In the page's menu: a day gone by, picked by its date. Opened by its button and not as the date is turned to: a phone's
 * wheel passes through every day on the way. */
export function WriteDay({ pages, under, write }: WriteIn) {
  const today = localDate();
  const [date, setDate] = useState(() => addDays(today, -1));
  useDayHeld(pages, under, date);
  return (
    <form className="nt-menu nt-write-day" aria-label={t("notes.jots.other")} onSubmit={(event) => { event.preventDefault(); if (date) write(date); }}>
      <input type="date" value={date} max={today} required autoFocus aria-label={t("notes.jots.which")} onChange={(event) => setDate(event.target.value)} />
      <button type="submit" className="nt-btn nt-pri">{t("notes.jots.write")}</button>
    </form>
  );
}
