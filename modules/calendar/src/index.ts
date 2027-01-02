/** The calendar module: the user's Google Calendar, mirrored for reading (docs/design/workspace-architecture.md W6),
 * and the calendar Zirma keeps itself (own.ts), whose times are in the same mirror.
 *
 * Google is the source of truth for what is Google's; no event is kept in both. A sync every few minutes reads each
 * connected account's shown calendars, this month and the next (and a week on either side), and replaces that
 * account's events here. The pages read the mirror, so they never wait on Google. A run does not: what a model is told
 * of an account's events is asked of Google's server for an AI each time (ai.ts, docs/design/google-mcp.md).
 *
 * Writing (moving a meeting, holding time) is only ever proposed by a run; the user adds and changes events themselves on
 * the calendar page. What they do by hand is delivered by write.ts, what a run proposed by ai-write.ts; either way what
 * Google answers is written into the mirror at once.
 */
import { createHash } from "node:crypto";
import { forgetReminders, localDate, recordDomainEvent, withDefaultActor, type World, defineModule, defineQuery, defineRoute, defineTool, Refused, ServiceError, Type, type ModuleServices } from "@zirma/module-kit";
import { daySources, describeEvents, describeOne, seenOf } from "./ai.ts";
import { byAi, deliverByAi } from "./ai-write.ts";
import { eventsBetween, listEvents } from "./events.ts";
import { addDays, readAccount } from "./google.ts";
import { calendarSources, colourSeries, everySource, mirrorWindow, OWN_NAME, putEvent } from "./mirror.ts";
import { here, ownFile, refreshOwn, takeOwn, wroteOwn } from "./own.ts";
import { calendarOps, calendarQueries, calendarWriteTools, deliverCalendar, eventNow, pendingChanges } from "./write.ts";
import { OWN, type CalendarEvent, type CalendarSnapshot, type CalendarSource } from "./types.ts";

export type { CalendarEvent, CalendarPending, CalendarSnapshot, CalendarSource, CalendarWhen } from "./types.ts";
export { calendarSources, mirrorWindow } from "./mirror.ts";
export { eventsBetween, listEvents } from "./events.ts";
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

/** An account is gone: its events, its calendars and their colours, and the reminders of its events. */
function forgetCalendar(world: World, account: string): void {
  world.tx((db) => {
    const had = ["calendar_events", "calendar_sources", "calendar_colours"].map((table) => db.prepare(`DELETE FROM ${table} WHERE account = ?`).run(account).changes);
    forgetReminders(world, "event", new Set(db.prepare("SELECT id FROM calendar_events").all().map((row) => row.id as string)));
    if (had.some(Number)) recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${account}`, payload: { removed: true } });
  });
}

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
    for (const account of gone) forgetCalendar(world, account);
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
      description: "The user's schedule from their calendars (Google's, and the one Zirma keeps itself), day by day: times, titles, places, invitations they declined or have not answered, and each event's id in brackets (for calendar_move and calendar_respond). Use it for questions about their day, free time, or what is coming up, and with `event` for the one event a request is about (picked on the Calendar page, or what a todo was made from).",
      level: "read",
      parameters: Type.Object({
        from: Day("First day, YYYY-MM-DD; today if left out"),
        to: Day("Last day, YYYY-MM-DD, at most 35 days after from; a week from `from` if left out"),
        event: Type.Optional(Type.String({ minLength: 1, maxLength: 1500, description: "Instead of days: an event's id, to read that one alone, with its notes; `selected` for the one picked on the page the message came from" })),
      }),
      describe: (_world, params) => [params.from, params.to].filter(Boolean).join(" – "),
      async execute(world, params, reach) {
        if (params.event) return describeOne(await eventNow(world, reach, params.event));
        const from = params.from ?? localDate();
        let to = params.to ?? addDays(from, 6);
        if (to < from) to = from;
        if (to > addDays(from, 35)) to = addDays(from, 35);
        const seen = await seenOf(world, reach, from, to);
        const text = describeEvents(seen, from, to);
        // What it read of today, for the run's record: only when the listing has today and every account was read.
        const today = localDate();
        if (today < from || today > to || !seen.calendars.length || seen.unread.length || seen.left) return text;
        return { text, sources: { calendar: daySources(seen.events, today) } };
      },
    }),
    ...calendarWriteTools,
  ],
  views: [{ id: "week", title: "Calendar" }],
  guidance: [
    "Calendar: calendar_list reads the user's Google Calendar as it is now, for the accounts they let you in to, and the calendar Zirma keeps itself (called Zirma), which needs no account. When it says an account was not read, say so in your answer: never take those days as free.",
    "To add an event or hold time, move an event the user organizes, or answer an invitation, propose it (calendar_add, calendar_move, calendar_respond inside `propose`): nothing changes in their calendar until they accept.",
    "An event Zirma keeps itself (its id starts with zirma:) can also be changed or deleted, one time of it or that time and every later one: propose calendar_change or calendar_remove. For any other event there is no tool to cancel or delete it: say so, and that they can delete one they organize on the Calendar page here (open it with show_view); for someone else's meeting, propose declining it.",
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
  forget: { account: forgetCalendar, wrote: wroteOwn, take: takeOwn },
  sync: { everyMs: 5 * 60_000, run: syncCalendar },
  deliver: (world, outbound, services, signal) => (byAi(outbound) ? deliverByAi : deliverCalendar)(world, outbound, services, signal),
});
