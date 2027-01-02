/** The events the module holds, as the pages are shown them: the mirror of each connected account, and the calendar Zirma
 * keeps itself. What a model is told of an account's events is not read here but asked of Google (ai.ts).
 */
import { localDate, type World } from "@zirma/module-kit";
import { everySource, mirrorWindow, seriesOf, type MirrorRow } from "./mirror.ts";
import { ownBetween } from "./own.ts";
import { OWN, type CalendarEvent } from "./types.ts";

/** The mirror's events touching the days from `from` to `to` (inclusive), by start. */
export function listEvents(world: World, from: string, to: string): CalendarEvent[] {
  return asEvents(world, world.db.prepare(`SELECT * FROM calendar_events WHERE end_date >= ? AND start_date <= ?
    ORDER BY start_date, all_day DESC, start_at, title`).all(from, to) as unknown as MirrorRow[]);
}

/** The same, with the events of Zirma's own calendar on days the mirror does not hold: those are known for good. Not
 * for more than a few months at a time, since what repeats may have no end. */
export function eventsBetween(world: World, from: string, to: string): CalendarEvent[] {
  const held = mirrorWindow(localDate()), events = listEvents(world, from, to);
  if (from >= held.from && to <= held.to) return events;
  const there = new Set(events.filter((event) => event.account === OWN).map((event) => event.id));
  const far = asEvents(world, ownBetween(world.db, from, to).filter((row) => !there.has(row.id)));
  return [...events, ...far].sort((a, b) => a.startDate.localeCompare(b.startDate) || Number(b.allDay) - Number(a.allDay) || (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title));
}

/** Rows as events: with their colour, and what the user may do with them. */
export function asEvents(world: World, rows: readonly MirrorRow[]): CalendarEvent[] {
  const sources = everySource(world);
  const colour = new Map(sources.flatMap((source) => source.calendars.map((calendar) => [`${source.account}|${calendar.id}`, calendar.k] as const)));
  const varied = new Set(sources.flatMap((source) => source.calendars.filter((calendar) => calendar.varied).map((calendar) => `${source.account}|${calendar.id}`)));
  const series = new Map(world.db.prepare("SELECT account, series, k FROM calendar_colours").all().map((row) => [`${row.account as string}|${row.series as string}`, row.k as string]));
  const writable = new Set(sources.flatMap((source) => source.canWrite ? source.calendars.filter((calendar) => calendar.writable).map((calendar) => `${source.account}|${calendar.id}`) : []));
  return rows.map((row) => ({
    id: row.id, account: row.account, calendarId: row.calendar_id, calendar: row.calendar,
    ...(row.etag ? { etag: row.etag } : {}),
    title: row.title, allDay: row.all_day === 1, startDate: row.start_date, endDate: row.end_date,
    ...(row.start_at !== null ? { start: new Date(row.start_at).toISOString(), end: new Date(row.end_at!).toISOString() } : {}),
    ...(row.location ? { location: row.location } : {}),
    ...(row.link ? { link: row.link } : {}),
    ...(row.meeting ? { meeting: row.meeting } : {}),
    ...(row.organizer ? { organizer: row.organizer } : {}),
    ...(row.response ? { response: row.response as CalendarEvent["response"] } : {}),
    attendees: row.attendees,
    k: (varied.has(`${row.account}|${row.calendar_id}`) ? series.get(`${row.account}|${seriesOf(row.title)}`) : undefined) ?? colour.get(`${row.account}|${row.calendar_id}`) ?? "gray",
    editable: row.organizer_self === 1 && writable.has(`${row.account}|${row.calendar_id}`),
    invited: !!row.response && row.organizer_self !== 1 && writable.has(`${row.account}|${row.calendar_id}`),
    ...(row.recurring ? { recurring: row.recurring } : {}),
  }));
}
