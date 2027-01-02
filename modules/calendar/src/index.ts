/** The calendar module: the user's Google Calendar, mirrored for reading (docs/design/workspace-architecture.md W6),
 * and the calendar Zirma keeps itself (own.ts), whose times are in the same mirror.
 *
 * Google is the source of truth for what is Google's; no event is kept in both. A sync every few minutes reads each
 * connected account's shown calendars, this month and the next (and a week on either side), and replaces that
 * account's events here. Devices and runs read the mirror, so a question about the schedule never waits on Google. Writing (moving a meeting, holding
 * time) is only ever proposed by a run; the user adds and changes events themselves on the calendar page. Either way
 * the change is delivered by write.ts, and what Google answers is written into the mirror at once.
 */
import { createHash } from "node:crypto";
import { localDate, localTime, recordDomainEvent, withDefaultActor, type World, defineModule, defineQuery, defineRoute, defineTool, Refused, ServiceError, Type, type ModuleServices } from "@zirma/module-kit";
import { addDays, readAccount } from "./google.ts";
import { calendarSources, colourSeries, everySource, mirrorWindow, OWN_NAME, putEvent, seriesOf, type MirrorRow } from "./mirror.ts";
import { here, ownBetween, ownFile, refreshOwn } from "./own.ts";
import { calendarOps, calendarQueries, calendarWriteTools, deliverCalendar, pendingChanges } from "./write.ts";
import { OWN, type CalendarEvent, type CalendarSnapshot, type CalendarSource } from "./types.ts";

export type { CalendarEvent, CalendarPending, CalendarSnapshot, CalendarSource, CalendarWhen } from "./types.ts";
export { calendarSources, mirrorWindow } from "./mirror.ts";
export { mapEvent, addDays, newEventId, type GoogleEvent } from "./google.ts";
export { deliverCalendar, type AddInput, type DeleteInput, type EditInput, type MoveInput, type RespondInput } from "./write.ts";

const MIGRATIONS = [{
  id: "calendar:1",
  sql: `
CREATE TABLE calendar_events (
  account TEXT NOT NULL CHECK (length(account) BETWEEN 1 AND 320),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 300),
  calendar_id TEXT NOT NULL,
  calendar TEXT NOT NULL,
  title TEXT NOT NULL,
  all_day INTEGER NOT NULL CHECK (all_day IN (0, 1)),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_at INTEGER,
  end_at INTEGER,
  location TEXT,
  link TEXT,
  meeting TEXT,
  organizer TEXT,
  response TEXT,
  attendees INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account, id)
) STRICT;
CREATE INDEX calendar_events_day ON calendar_events(start_date, start_at);
CREATE TABLE calendar_sources (
  account TEXT PRIMARY KEY NOT NULL,
  synced_at TEXT,
  error TEXT,
  reconnect INTEGER NOT NULL DEFAULT 0 CHECK (reconnect IN (0, 1)),
  calendars TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(calendars)),
  digest TEXT
) STRICT;
`,
}, {
  // For writing (write.ts): each event's version and whether the user organizes it; whether an account may write.
  id: "calendar:2",
  sql: `
ALTER TABLE calendar_events ADD COLUMN etag TEXT;
ALTER TABLE calendar_events ADD COLUMN organizer_self INTEGER NOT NULL DEFAULT 0 CHECK (organizer_self IN (0, 1));
ALTER TABLE calendar_sources ADD COLUMN can_write INTEGER NOT NULL DEFAULT 0 CHECK (can_write IN (0, 1));
UPDATE calendar_sources SET digest = NULL;
`,
}, {
  // The colour of each series in the user's own calendars: kept, so a series does not change colour between syncs.
  id: "calendar:3",
  sql: `
CREATE TABLE calendar_colours (
  account TEXT NOT NULL,
  series TEXT NOT NULL CHECK (length(series) BETWEEN 1 AND 300),
  k TEXT NOT NULL,
  PRIMARY KEY (account, series)
) STRICT;
UPDATE calendar_sources SET digest = NULL;
`,
}, {
  // Which repeating event an event is one time of (the todo list keeps one todo for a weekly one, not one a time).
  id: "calendar:4",
  sql: `
ALTER TABLE calendar_events ADD COLUMN recurring TEXT;
UPDATE calendar_sources SET digest = NULL;
`,
}, {
  // An event's description, for changing it on the calendar page (kept out of the snapshot: read when one is opened).
  id: "calendar:5",
  sql: `
ALTER TABLE calendar_events ADD COLUMN notes TEXT;
UPDATE calendar_sources SET digest = NULL;
`,
}, {
  // Earlier versions could send an undo while its add was retrying. If it already ran, repeat the
  // idempotent delete after the add's last attempt. Match the account and calendar as well as the event.
  id: "calendar:6",
  sql: `
UPDATE core_outbound AS undo SET after_id = creation.id,
  state = 'queued', attempts = 0, error = NULL, result = NULL
FROM core_outbound AS creation
WHERE undo.module = 'calendar' AND undo.action = 'delete' AND undo.state IN ('queued', 'sending', 'done')
  AND creation.module = 'calendar' AND creation.action = 'add' AND creation.state IN ('queued', 'sending')
  AND creation.rowid < undo.rowid
  AND json_extract(creation.payload, '$.account') = json_extract(undo.payload, '$.account')
  AND json_extract(creation.payload, '$.calendarId') = json_extract(undo.payload, '$.calendarId')
  AND json_extract(creation.payload, '$.eventId') = json_extract(undo.payload, '$.eventId');
`,
}, {
  // The calendar Zirma keeps itself (own.ts). `starts` and `ends` are the first time's by the clock of `zone`
  // (2027-01-20T10:00), or its days when it is all day; a change's columns are NULL where that time is as the event is.
  id: "calendar:7",
  sql: `
CREATE TABLE calendar_own (
  id TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL,
  root TEXT NOT NULL,
  title TEXT NOT NULL,
  all_day INTEGER NOT NULL CHECK (all_day IN (0, 1)),
  starts TEXT NOT NULL,
  ends TEXT NOT NULL,
  zone TEXT NOT NULL,
  repeat TEXT CHECK (repeat IS NULL OR json_valid(repeat)),
  location TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX calendar_own_root ON calendar_own(root, starts);
CREATE TABLE calendar_own_changes (
  event_id TEXT NOT NULL REFERENCES calendar_own(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  cancelled INTEGER NOT NULL CHECK (cancelled IN (0, 1)),
  title TEXT,
  starts TEXT,
  ends TEXT,
  location TEXT,
  notes TEXT,
  PRIMARY KEY (event_id, day)
) STRICT;
`,
}, {
  // Earlier versions kept only the first 4,000 characters of an event's notes. Until Google is read again, such an
  // event has no version here, so an edit is first compared with what Google has: one of the cut notes is not
  // written. (4,000 as JavaScript counts are at least 2,000 as SQLite does.)
  id: "calendar:8",
  sql: `
UPDATE calendar_events SET etag = NULL WHERE account != 'zirma' AND length(notes) >= 2000;
UPDATE calendar_sources SET digest = NULL;
`,
}];

const canRead = (capabilities: readonly string[]) => capabilities.includes("calRead") || capabilities.includes("calWrite");

/** Brings the mirror of Zirma's own calendar to this month, then reads every connected account; one that fails keeps
 * its last events and says why (and, unless it needs reconnecting, asks for a retry soon). Records `calendar.synced`
 * only when something changed, so devices refresh without the log filling up every few minutes. */
export async function syncCalendar(world: World, services: ModuleServices, signal?: AbortSignal, now: number = Date.now()): Promise<{ retrySoon: boolean } | void> {
  const google = services.google;
  const readable = (google?.accounts() ?? []).filter((account) => canRead(account.capabilities));
  const accounts = readable.map((account) => account.email);
  const writes = new Set(readable.filter((account) => account.capabilities.includes("calWrite")).map((account) => account.email));
  const today = localDate(new Date(now));
  refreshOwn(world, now);
  withDefaultActor("system", () => world.tx((db) => {
    const gone = db.prepare("SELECT account FROM calendar_sources").all().map((row) => row.account as string).filter((account) => !accounts.includes(account));
    for (const account of gone) {
      db.prepare("DELETE FROM calendar_events WHERE account = ?").run(account);
      db.prepare("DELETE FROM calendar_sources WHERE account = ?").run(account);
      db.prepare("DELETE FROM calendar_colours WHERE account = ?").run(account);
      recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${account}`, payload: { removed: true } });
    }
  }));
  let retrySoon = false;
  for (const account of accounts) {
    if (signal?.aborted) return;
    let result: Awaited<ReturnType<typeof readAccount>> | null = null;
    let failure: { error: string; reconnect: boolean } | null = null;
    try {
      const session = await google!.session(account);
      const window = mirrorWindow(today);
      result = await readAccount(session, window.from, window.to, signal);
    } catch (error) {
      if (signal?.aborted) return;
      failure = { error: (error as Error).message.slice(0, 300), reconnect: error instanceof ServiceError && error.code === "reconnect" };
      if (!failure.reconnect) retrySoon = true;
    }
    withDefaultActor("system", () => world.tx((db) => {
      const before = db.prepare("SELECT digest, error FROM calendar_sources WHERE account = ?").get(account);
      if (failure) {
        db.prepare(`INSERT INTO calendar_sources (account, error, reconnect, can_write) VALUES (?, ?, ?, ?)
          ON CONFLICT(account) DO UPDATE SET error = excluded.error, reconnect = excluded.reconnect, can_write = excluded.can_write`).run(account, failure.error, failure.reconnect ? 1 : 0, writes.has(account) ? 1 : 0);
        if (before?.error !== failure.error) recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${account}`, payload: { error: failure.error } });
        return;
      }
      const digest = createHash("sha256").update(JSON.stringify(result!)).digest("hex");
      db.prepare(`INSERT INTO calendar_sources (account, synced_at, error, reconnect, calendars, digest, can_write) VALUES (?, ?, NULL, 0, ?, ?, ?)
        ON CONFLICT(account) DO UPDATE SET synced_at = excluded.synced_at, error = NULL, reconnect = 0, calendars = excluded.calendars, digest = excluded.digest, can_write = excluded.can_write`)
        .run(account, new Date(now).toISOString(), JSON.stringify(result!.calendars), digest, writes.has(account) ? 1 : 0);
      if (before?.digest === digest && !before?.error) return;
      db.prepare("DELETE FROM calendar_events WHERE account = ?").run(account);
      for (const event of result!.events) putEvent(db, account, event);
      colourSeries(world, account);
      recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${account}`, payload: { events: result!.events.length } });
    }));
  }
  return { retrySoon };
}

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

function asEvents(world: World, rows: readonly MirrorRow[]): CalendarEvent[] {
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

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The schedule as a run reads it: day by day, with what could not be read. */
export function describeEvents(world: World, from: string, to: string): string {
  const sources = everySource(world).filter((source) => source.used), accounts = sources.filter((source) => source.provider === "google");
  if (!sources.length) return "The user's calendar is empty. An event can be put in Zirma's own calendar, or they can connect Google (calendar) in Settings.";
  const events = eventsBetween(world, from, to);
  const lines: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const [y, m, d] = day.split("-").map(Number);
    const todays = events.filter((event) => event.startDate <= day && event.endDate >= day);
    lines.push(`${DAY[new Date(y, m - 1, d).getDay()]} ${day}${todays.length ? "" : ": nothing"}`);
    for (const event of todays) {
      const when = event.allDay || !event.start ? "all day" : `${event.startDate === day ? localTime(event.start) : "…"}–${event.endDate === day ? localTime(event.end!) : "…"}`;
      const extra = [event.location, event.response === "declined" ? "declined" : event.response === "needsAction" ? "not answered" : null, event.account === OWN && event.recurring ? "repeats" : null, sources.length > 1 || sources[0].calendars.length > 1 ? event.calendar : null]
        .filter(Boolean).join("; ");
      lines.push(`  ${when} ${event.title}${extra ? ` (${extra})` : ""} [${event.id}]`);
    }
  }
  const held = mirrorWindow(localDate());
  const notes = [
    ...(accounts.length && (from < held.from || to > held.to) ? [`(Google is read only from ${held.from} to ${held.to}; on other days there may be events not listed here.)`] : []),
    ...accounts.flatMap((source) => (source.error ? [`Could not read ${source.account} just now (${source.error}); this may be out of date.`] : [])),
  ];
  const synced = sources.map((source) => source.syncedAt).filter(Boolean).sort().at(-1);
  return [...lines, ...(synced ? [`(Read from Google at ${localTime(synced!)}.)`] : []), ...notes].join("\n");
}

/** One day's events as a run's record of what it read keeps them (the brief's timeline): one going on from the day
 * before has no start, one going on into the next no end. */
export function eventsOfDay(world: World, day: string): Array<{ id: string; title: string; allDay: boolean; start: string | null; end: string | null }> {
  return listEvents(world, day, day).filter((event) => event.startDate <= day && event.endDate >= day).map((event) => {
    const allDay = event.allDay || !event.start;
    return {
      id: event.id, title: event.title.slice(0, 300), allDay,
      start: !allDay && event.startDate === day ? localTime(event.start!) : null,
      end: !allDay && event.endDate === day ? localTime(event.end!) : null,
    };
  });
}

const DAY_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
const Day = (description: string) => Type.Optional(Type.String({ pattern: DAY_PATTERN, description }));

/** The calendar as a device is shown it: the events in the mirror's window, what is waiting to go out, and how each
 * account's last read went. */
export function calendarSnapshot(world: World): CalendarSnapshot {
  const today = localDate();
  const { from, to } = mirrorWindow(today);
  return { today, zone: here(), from, to, events: listEvents(world, from, to), pending: pendingChanges(world), sources: everySource(world) };
}

/** The calendar as the todo list keeps up with it (the todo module's `CalendarView`): Zirma's own is a source too, one
 * that is always read. */
export function calendarForTodos(world: World): { today: string; events: CalendarEvent[]; sources: Array<Pick<CalendarSource, "account" | "syncedAt" | "error"> & { own?: boolean }> } {
  const today = localDate();
  const { from, to } = mirrorWindow(today);
  return { today, events: listEvents(world, from, to), sources: [...calendarSources(world), { account: OWN, syncedAt: new Date(world.now()).toISOString(), error: null, own: true }] };
}

/** An event a run read, as the home node kept it; `k` is its colour slot in the calendar now. */
interface ReadEvent { id: string; k?: string }
/** The events a run read, each with the colour it has in the calendar today. One that has since gone keeps none. */
export function eventsToday<E extends ReadEvent>(read: readonly E[] | null | undefined, events: ReadonlyArray<{ id: string; k: string }>): E[] | null {
  const colours = new Map(events.map((event) => [event.id, event.k]));
  return read?.map((event) => (colours.has(event.id) ? { ...event, k: colours.get(event.id)! } : event)) ?? null;
}

export const calendarModule = defineModule({
  id: "calendar",
  title: "Calendar",
  migrations: MIGRATIONS,
  ops: calendarOps,
  queries: [...calendarQueries, defineQuery({
    // The days of Zirma's own calendar on a stretch the snapshot does not hold: another month, turned to on the page.
    name: "calendar.days",
    input: Type.Object({ from: Type.String({ pattern: DAY_PATTERN }), to: Type.String({ pattern: DAY_PATTERN }) }),
    run(world, { from, to }) {
      if (to < from || to > addDays(from, 62)) throw new Refused("invalid", "Two months at most", { field: "to" });
      return { events: eventsBetween(world, from, to).filter((event) => event.account === OWN) };
    },
  })],
  tools: [
    defineTool({
      name: "calendar_list",
      label: "Calendar",
      description: "The user's schedule from their calendars (Google's, and the one Zirma keeps itself), day by day: times, titles, places, invitations they declined or have not answered, and each event's id in brackets (for calendar_move and calendar_respond). Use it for questions about their day, free time, or what is coming up.",
      level: "read",
      parameters: Type.Object({
        from: Day("First day, YYYY-MM-DD; today if left out"),
        to: Day("Last day, YYYY-MM-DD, at most 35 days after from; a week from `from` if left out"),
      }),
      describe: (_world, params) => [params.from, params.to].filter(Boolean).join(" – "),
      execute(world, params) {
        const from = params.from ?? localDate();
        let to = params.to ?? addDays(from, 6);
        if (to < from) to = from;
        if (to > addDays(from, 35)) to = addDays(from, 35);
        const text = describeEvents(world, from, to);
        // What it read of today, for the run's record: only when the listing has today and every account was read just now.
        const today = localDate(), known = everySource(world).filter((source) => source.used);
        if (today < from || today > to || !known.length || known.some((source) => source.error)) return text;
        return { text, sources: { calendar: eventsOfDay(world, today) } };
      },
    }),
    ...calendarWriteTools,
  ],
  views: [{ id: "week", title: "Calendar" }],
  guidance: [
    "Calendar: the user's Google Calendar is mirrored here and refreshed every few minutes, and Zirma keeps a calendar of its own (called Zirma), which needs no account; calendar_list reads both.",
    "To add an event or hold time, move an event the user organizes, or answer an invitation, propose it (calendar_add, calendar_move, calendar_respond inside `propose`): nothing changes in their calendar until they accept.",
    "An event Zirma keeps itself (its id starts with zirma:) can also be changed or deleted, one time of it or that time and every later one: propose calendar_change or calendar_remove. For any other event there is no tool to cancel or delete it: say so, and that they can delete one they organize on the Calendar page here (open it with show_view); for someone else's meeting, propose declining it.",
    "Days that are something themselves (an anniversary, a birthday, a trip, guests staying) are a whole-day event, with date and, for several days, end_date; something done on one of them at an hour is an event of its own, in the same `propose`. Never fold one into the other's title or notes alone. It repeats only when they say it comes round (\"every year\").",
    "A timetable, said or in a picture or file: one calendar_add per class, all in one `propose`, with the days off in skip.",
    "Propose straight away from what they said, without asking first: an event with no end is one hour unless its kind suggests otherwise (an exam is two or three), a part of the day with no hour (\"afternoon\") is a hold over that part, and times are the user's local time. Say what you assumed in the summary; they change it there.",
  ].join(" "),
  snapshot: calendarSnapshot,
  // Changes on their way to Google are drawn too, which accounts are connected, and what the user calls them.
  routes: [
    /** Zirma's own calendar as a file any other calendar reads in: as it is now, and never kept anywhere. */
    defineRoute({
      method: "GET", path: "/api/calendar/export", access: "device",
      handle: ({ world }) => ({
        status: 200, bytes: new TextEncoder().encode(ownFile(world)),
        headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="${OWN_NAME}.ics"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      }),
    }),
  ],
  snapshotAfter: ["outbound.", "connection.", "settings."],
  // Its events, to be told about before they start (a day off is not a meeting: the todo list's words say which).
  reminders: {
    read: (world) => ({
      events: calendarSnapshot(world).events.map((event) => ({
        id: event.id, title: event.title, allDay: event.allDay, start: event.start, location: event.location, meeting: event.meeting,
        response: event.response, calendarId: event.calendarId, dayOff: false,
      })),
    }),
  },
  sourcesToday: (world, read) => (read.calendar ? { calendar: eventsToday(read.calendar as ReadEvent[], calendarSnapshot(world).events) } : {}),
  sync: { everyMs: 5 * 60_000, run: syncCalendar },
  deliver: deliverCalendar,
});
