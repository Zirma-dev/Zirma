import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_MIGRATIONS, listEvents as coreEvents, openWorld, updateSettings, type World } from "@zirma/core";
import { ServiceError, type GoogleService } from "@zirma/module-kit";
import { calendarModule, eventsToday, mapEvent, mirrorWindow, syncCalendar, type CalendarSnapshot } from "../src/index.ts";
import { aiOver, listed } from "./google-ai.ts";

const world = (): World => openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
/** Local time on the home node, as Google would send it (an instant). 2026-11-19 is a Thursday. */
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, day, hours, minutes).toISOString();
const NOW = new Date(2026, 10, 19, 8, 0).getTime();
const synced = (w: World) => coreEvents(w).events.filter((event) => event.kind === "calendar.synced");

test("Google's events become ours: zones, exclusive all-day ends, midnight, cancellations, the user's answer", () => {
  const timed = mapEvent({ id: "e1", summary: " Standup ", start: { dateTime: at(19, 9) }, end: { dateTime: at(19, 9, 30) }, location: "Room 3",
    hangoutLink: "https://meet.google.com/abc", attendees: [{ self: true, responseStatus: "declined" }, {}], organizer: { email: "mia@example.com" } }, "primary", "Me")!;
  assert.deepEqual([timed.title, timed.startDate, timed.endDate, timed.allDay, timed.response, timed.attendees, timed.meeting, timed.organizer],
    ["Standup", "2026-11-19", "2026-11-19", false, "declined", 2, "https://meet.google.com/abc", "mia@example.com"]);
  const allDay = mapEvent({ id: "e2", summary: "Trip", start: { date: "2026-11-20" }, end: { date: "2026-11-23" } }, "primary", "Me")!;
  assert.deepEqual([allDay.startDate, allDay.endDate, allDay.allDay], ["2026-11-20", "2026-11-22", true], "Google's end date is the day after");
  const late = mapEvent({ id: "e3", start: { dateTime: at(19, 22) }, end: { dateTime: at(20, 0) } }, "primary", "Me")!;
  assert.deepEqual([late.title, late.endDate], ["(no title)", "2026-11-19"], "ending at midnight belongs to the day it ran");
  assert.equal(mapEvent({ id: "e4", status: "cancelled", start: { date: "2026-11-19" } }, "primary", "Me"), null);
  assert.equal(mapEvent({ id: "e5", start: {} }, "primary", "Me"), null);
  assert.equal(mapEvent({ id: "e6", start: { dateTime: at(19, 9) }, organizer: { self: true, email: "me@example.com" } }, "primary", "Me")!.organizer, null);
});

/** A Google that answers by URL; `fail` makes one account's session throw. */
function fakeGoogle(events: Record<string, unknown[]>, options: { fail?: ServiceError; accounts?: GoogleService["accounts"] } = {}): GoogleService & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    accounts: options.accounts ?? (() => [{ email: "me@example.com", capabilities: ["calRead", "mailRead"] }, { email: "mail-only@example.com", capabilities: ["mailRead"] }]),
    async session(email) {
      if (options.fail) throw options.fail;
      return {
        async send(): Promise<{ status: number; body: Record<string, unknown> }> { throw new Error("no writes in this test"); },
        async get(url) {
          calls.push(`${email} ${url.split("?")[0].split("/v3/")[1]}`);
          if (url.includes("/calendarList")) {
            return { items: [{ id: "me@example.com", summary: "me@example.com", primary: true }, { id: "team", summary: "Team", selected: true }, { id: "holidays", summary: "Holidays", selected: false }] };
          }
          const calendar = decodeURIComponent(url.split("/calendars/")[1].split("/events")[0]);
          return { items: events[calendar] ?? [] };
        },
      };
    },
  };
}

test("a sync mirrors the shown calendars of each account that may read them, and says so only when something changed", async (t) => {
  // The page shows the mirror around today: today is NOW, the day the events are on, whatever the clock says.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = world();
  const google = fakeGoogle({
    "me@example.com": [{ id: "a", summary: "Dentist", start: { dateTime: at(19, 15) }, end: { dateTime: at(19, 16) }, recurringEventId: "checkups" }],
    team: [{ id: "b", summary: "Offsite", start: { date: "2026-11-20" }, end: { date: "2026-11-21" } }],
  });
  await syncCalendar(w, { google }, undefined, NOW);
  assert.ok(google.calls.every((call) => call.startsWith("me@example.com")), "the mail-only account is not asked about its calendar");
  assert.ok(!google.calls.some((call) => call.includes("holidays")), "calendars the user hides in Google are left out");
  const snapshot = calendarModule.snapshot!(w) as CalendarSnapshot;
  assert.deepEqual(snapshot.events.map((event) => [event.title, event.calendar, event.k]), [["Dentist", "me@example.com", "blue"], ["Offsite", "Team", "green"]]);
  assert.deepEqual(snapshot.events.map((event) => event.recurring), ["me@example.com:checkups", undefined], "one time of an event that repeats says which");
  assert.equal(snapshot.sources[0].error, null);
  assert.equal(snapshot.sources[0].name, "example", "an account goes by a name worked out from its address");
  updateSettings(w, { mailboxes: { names: { "me@example.com": "Home" } } });
  assert.equal((calendarModule.snapshot!(w) as CalendarSnapshot).sources[0].name, "Home", "or by the one the user gave its mailbox");
  assert.ok(calendarModule.snapshotAfter?.includes("settings."), "and the page hears of a new name");
  assert.equal(synced(w).length, 1);

  await syncCalendar(w, { google }, undefined, NOW + 300_000);
  assert.equal(synced(w).length, 1, "nothing changed: nothing recorded");

  const { text } = await listed(w, aiOver(google), "2026-11-19", "2026-11-20");
  assert.match(text, /Thu 2026-11-19\n {2}15:00–16:00 Dentist \(me@example\.com\)/);
  assert.match(text, /Fri 2026-11-20\n {2}all day Offsite \(Team\)/);
});

test("in a calendar of the user's own each series has its own colour, and keeps it; a calendar they only read is one colour", async (t) => {
  // The page shows the mirror around today: today is NOW, the day the events are on, whatever the clock says.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = world();
  const event = (id: string, summary: string, day: number) => ({ id, summary, start: { dateTime: at(day, 9) }, end: { dateTime: at(day, 10) } });
  const google = (mine: unknown[]): GoogleService => ({
    accounts: () => [{ email: "me@example.com", capabilities: ["calRead"] }],
    async session() {
      return {
        async send(): Promise<{ status: number; body: Record<string, unknown> }> { throw new Error("no writes in this test"); },
        async get(url) {
          if (url.includes("/calendarList")) return { items: [{ id: "me@example.com", summary: "Me", primary: true, accessRole: "owner" }, { id: "school", summary: "School", selected: true, accessRole: "reader" }] };
          return { items: url.includes("/calendars/school/") ? [event("s1", "Exams", 20), event("s2", "Break", 21)] : mine };
        },
      };
    },
  });
  const colours = () => Object.fromEntries((calendarModule.snapshot!(w) as CalendarSnapshot).events.map((item) => [item.title, item.k]));

  await syncCalendar(w, { google: google([event("a", "Run", 19), event("b", "Read", 19), event("c", "Read", 20), event("d", " read ", 21)]) }, undefined, NOW);
  assert.deepEqual(colours(), { Read: "blue", read: "blue", Run: "orange", Exams: "green", Break: "green" }, "the series seen most chooses first, and none takes the read-only calendar's colour while another is free");
  assert.deepEqual((calendarModule.snapshot!(w) as CalendarSnapshot).sources[0].calendars.map((calendar) => [calendar.name, calendar.varied]), [["Me", true], ["School", false]]);

  await syncCalendar(w, { google: google([event("a", "Run", 19), event("e", "Lab", 20), event("f", "Lab", 21), event("g", "Lab", 22)]) }, undefined, NOW + 300_000);
  assert.deepEqual([colours().Run, colours().Lab], ["orange", "blue"], "Run keeps its colour; the new series takes the one that now carries the fewest events");
});

test("an account that cannot be read keeps its last events and says why; one disconnected leaves the mirror", async (t) => {
  // The page shows the mirror around today: today is NOW, the day the events are on, whatever the clock says.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = world();
  await syncCalendar(w, { google: fakeGoogle({ "me@example.com": [{ id: "a", summary: "Dentist", start: { dateTime: at(19, 15) } }] }) }, undefined, NOW);
  assert.deepEqual(await syncCalendar(w, { google: fakeGoogle({}, { fail: new ServiceError("unavailable", "Google could not be reached: fetch failed") }) }, undefined, NOW), { retrySoon: true }, "out of reach: try again soon");
  assert.deepEqual(await syncCalendar(w, { google: fakeGoogle({}, { fail: new ServiceError("reconnect", "Google refused the account's access") }) }, undefined, NOW), { retrySoon: false }, "needs the user: no retry");
  const snapshot = calendarModule.snapshot!(w) as CalendarSnapshot;
  assert.equal(snapshot.events.length, 1);
  assert.deepEqual([snapshot.sources[0].error, snapshot.sources[0].reconnect], ["Google refused the account's access", true]);

  await syncCalendar(w, { google: fakeGoogle({}, { accounts: () => [] }) }, undefined, NOW);
  const empty = calendarModule.snapshot!(w) as CalendarSnapshot;
  assert.deepEqual(empty, { today: empty.today, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...mirrorWindow(empty.today), events: [], pending: [], sources: empty.sources });
  assert.deepEqual(empty.sources.map((source) => [source.account, source.used]), [["zirma", false]], "only Zirma's own calendar is left, with nothing in it");
  assert.match((await listed(w, null, "2026-11-19", "2026-11-19")).text, /calendar is empty/);
  await syncCalendar(w, {}, undefined, NOW);
});

test("an answer with nothing in it is not an empty calendar: the last events stay, and it is asked again soon", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const events = { "me@example.com": [{ id: "a", summary: "Dentist", start: { dateTime: at(19, 15) } }] };
  for (const silent of ["/calendarList", "/events"]) {
    const w = world();
    const titles = () => (calendarModule.snapshot!(w) as CalendarSnapshot).events.map((event) => event.title);
    await syncCalendar(w, { google: fakeGoogle(events) }, undefined, NOW);
    const google = fakeGoogle(events), session = google.session;
    google.session = async (email) => {
      const real = await session(email);
      return { ...real, get: async (url) => (url.includes(silent) ? {} : real.get(url)) };
    };
    assert.deepEqual(await syncCalendar(w, { google }, undefined, NOW), { retrySoon: true }, silent);
    assert.deepEqual(titles(), ["Dentist"], silent);
    await syncCalendar(w, { google: fakeGoogle({}) }, undefined, NOW);
    assert.deepEqual(titles(), [], "a list Google says is empty is one");
    w.close();
  }
});

test("a list that comes in pages is read to its last one; one that does not end, or falls silent on the way, is a failed read, and the last events stay", async () => {
  const w = world();
  const event = (id: string) => ({ id, summary: id, start: { dateTime: at(19, 15) }, end: { dateTime: at(19, 16) } });
  // Google may send short pages, and empty ones: only a page with no token is the last.
  const calendars: unknown[][] = [[{ id: "hidden", summary: "Hidden", selected: false }], [], [{ id: "me@example.com", summary: "Me", primary: true }]];
  const events: unknown[][] = [["Standup"], [], ["Lunch"], ["Review"], [], ["Exam"], ["Dinner"]].map((names) => names.map(event));
  let endless = false, silent = false;
  const google: GoogleService = {
    accounts: () => [{ email: "me@example.com", capabilities: ["calRead"] }],
    session: async () => ({
      async send(): Promise<{ status: number; body: Record<string, unknown> }> { throw new Error("no writes in this test"); },
      async get(url) {
        const pages = url.includes("/calendarList") ? calendars : events;
        const page = Number(new URL(url).searchParams.get("pageToken") ?? 0);
        if (silent && pages === events && page === 3) return {};
        const more = page + 1 < pages.length || (endless && pages === events);
        return { items: pages[page] ?? [], ...(more ? { nextPageToken: String(page + 1) } : {}) };
      },
    }),
  };
  const titles = () => w.db.prepare("SELECT title FROM calendar_events ORDER BY title").all().map((row) => row.title);
  const all = ["Dinner", "Exam", "Lunch", "Review", "Standup"];
  await syncCalendar(w, { google }, undefined, NOW);
  assert.deepEqual(titles(), all);

  endless = true;
  assert.deepEqual(await syncCalendar(w, { google }, undefined, NOW + 300_000), { retrySoon: true });
  assert.deepEqual(titles(), all, "a part is not taken for the whole");
  assert.match(String(w.db.prepare("SELECT error FROM calendar_sources").get()!.error), /did not end/);

  endless = false;
  silent = true;
  assert.deepEqual(await syncCalendar(w, { google }, undefined, NOW + 600_000), { retrySoon: true });
  assert.deepEqual(titles(), all, "nor are the pages before a silent one");
  w.close();
});

test("the mirror holds this month and the next, whole, with a week on either side", () => {
  assert.deepEqual(mirrorWindow("2026-11-19"), { from: "2026-10-25", to: "2027-01-07" });
  assert.deepEqual(mirrorWindow("2026-12-01"), { from: "2026-11-24", to: "2027-02-07" }, "on the 1st: still a week back, and across the year");
  assert.deepEqual(mirrorWindow("2027-01-31"), { from: "2026-12-25", to: "2027-03-07" }, "February ends on its own last day");
});

test("events a run read get the colour they have in the calendar today; one that has gone keeps none", () => {
  const read = [{ id: "kept", title: "Lecture" }, { id: "gone", title: "Cancelled" }];
  assert.deepEqual(eventsToday(read, [{ id: "kept", k: "violet" }, { id: "other", k: "blue" }]), [{ id: "kept", title: "Lecture", k: "violet" }, { id: "gone", title: "Cancelled" }]);
  assert.equal(eventsToday(null, [{ id: "kept", k: "violet" }]), null, "a calendar that could not be read stays unread");
  const w = world();
  assert.deepEqual(calendarModule.sourcesToday!(w, { calendar: read }, ""), { calendar: read }, "an empty calendar colours nothing");
  assert.deepEqual(calendarModule.sourcesToday!(w, { mail: [] }, ""), {}, "a run that read no calendar gets none");
  w.close();
});
