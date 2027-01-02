import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { acceptProposal, CORE_MIGRATIONS, listEvents as coreEvents, listOutbound, openProposal, openWorld, splitAnswer, type World } from "@zirma/core";
import { applyStep, assistantTools, invokeOp, runQuery, ServiceError, type GoogleService } from "@zirma/module-kit";
import { calendarForTodos, calendarModule, listEvents, syncCalendar, type CalendarEvent, type CalendarSnapshot } from "../src/index.ts";
import { aiOver, listed, type AiGoogle } from "./google-ai.ts";
import type { AddInput } from "../src/write.ts";
import type { CalendarWritten } from "../src/types.ts";

/** 2027-01-18, a Monday: the mirror holds 2026-12-25 to 2027-03-07. */
const NOW = new Date(2027, 0, 18, 8, 0).getTime();
const ALL = ["0000-01-01", "9999-12-31"] as const;
function world(t: TestContext, now = NOW): World {
  t.mock.timers.enable({ apis: ["Date"], now });
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
  t.after(() => w.close());
  return w;
}
const instant = (local: string) => new Date(local).toISOString();
const at = (day: string, from: string, to: string) => ({ start: instant(`${day}T${from}`), end: instant(`${day}T${to}`) });
let requests = 0;
const ask = <R = CalendarWritten>(w: World, op: string, input: Record<string, unknown>) => invokeOp(w, [calendarModule], { op, requestId: `own-${requests++}`, input }).result as R;
const snapshotOf = (w: World) => calendarModule.snapshot!(w) as CalendarSnapshot;
const clock = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
/** What the mirror holds, a line a time: "01-20 10:00–11:30 Algebra". */
const line = (event: CalendarEvent) => `${event.startDate.slice(5)}${event.endDate === event.startDate ? "" : `–${event.endDate.slice(5)}`}${event.allDay ? "" : ` ${clock(event.start!)}–${clock(event.end!)}`} ${event.title}`;
const lines = (w: World, title?: string) => listEvents(w, ...ALL).filter((event) => event.account === "zirma" && (!title || event.title === title)).map(line);
const on = (w: World, day: string, title?: string) => listEvents(w, day, day).find((event) => event.account === "zirma" && (!title || event.title === title))!;
const kept = (w: World) => JSON.stringify([w.db.prepare("SELECT * FROM calendar_own ORDER BY id").all().map(({ updated_at: _, ...row }) => row), w.db.prepare("SELECT * FROM calendar_own_changes ORDER BY event_id, day").all()]);

let ids = 0;
/** Adds an event the way an accepted proposal does. */
function add(w: World, title: string, when: AddInput["when"], more: Partial<AddInput> = {}): string {
  const eventId = `own${ids++}`.replace(/[^0-9a-v]/g, "0").padEnd(8, "0");
  ask(w, "calendar.add", { account: "zirma", calendarId: "zirma", calendar: "Zirma", title, when, eventId, ...more });
  return eventId;
}
const algebra = (w: World, more: Partial<AddInput> = {}) => add(w, "Algebra", at("2027-01-18", "10:00", "11:30"), { repeat: { every: "week", on: ["MO", "WE", "FR"], until: "2027-02-05" }, ...more });
const change = (w: World, event: CalendarEvent, input: Record<string, unknown>) => ask(w, "calendar.edit", { account: "zirma", id: event.id, ...input });
const remove = (w: World, event: CalendarEvent, from?: "this" | "onwards") => ask(w, "calendar.delete", { account: "zirma", id: event.id, ...(from ? { from } : {}) });
const undo = (w: World, { undo: id }: CalendarWritten) => ask<{ ok: true }>(w, "calendar.undo", { change: id });

test("a class on three days a week is one event, its holidays left out, and it is there at once", (t) => {
  const w = world(t);
  algebra(w, { repeat: { every: "week", on: ["MO", "WE", "FR"], until: "2027-02-03", skip: ["2027-01-25", "2027-01-26", "2027-01-27"] }, location: "Room 3", notes: "Bring the book" });
  assert.deepEqual(lines(w), ["01-18 10:00–11:30 Algebra", "01-20 10:00–11:30 Algebra", "01-22 10:00–11:30 Algebra", "01-29 10:00–11:30 Algebra", "02-01 10:00–11:30 Algebra", "02-03 10:00–11:30 Algebra"]);
  const [first, second] = listEvents(w, ...ALL);
  assert.deepEqual([first.account, first.calendarId, first.calendar, first.location, first.editable, first.invited, first.attendees], ["zirma", "zirma", "Zirma", "Room 3", true, false, 0]);
  assert.match(first.id, /^zirma:[0-9a-v]+_2027-01-18$/);
  assert.equal(first.recurring, second.recurring);
  assert.equal(first.k, second.k);
  assert.deepEqual(runQuery([calendarModule], w, "calendar.event", { account: "zirma", id: first.id }), { notes: "Bring the book" });
  assert.equal(listOutbound(w).length, 0, "nothing waits to be sent");
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM calendar_own").get()!.n, 1);
});

test("the first time is one the rule has, and an event that would have none is refused", (t) => {
  const w = world(t);
  add(w, "Lab", at("2027-01-19", "14:00", "15:00"), { repeat: { every: "week", on: ["MO", "WE"], until: "2027-01-27" } });
  assert.deepEqual(lines(w), ["01-20 14:00–15:00 Lab", "01-25 14:00–15:00 Lab", "01-27 14:00–15:00 Lab"]);
  assert.throws(() => add(w, "Never", at("2027-01-19", "14:00", "15:00"), { repeat: { every: "week", on: ["MO"], until: "2027-01-20" } }), { code: "invalid" });
  assert.throws(() => add(w, "Never", at("2027-01-20", "14:00", "15:00"), { repeat: { every: "day", until: "2027-01-21", skip: ["2027-01-20", "2027-01-21"] } }), { code: "invalid" });
  assert.equal(lines(w, "Never").length, 0);
});

test("whole days, and a time that runs past midnight, cover the days they are on", (t) => {
  const w = world(t);
  add(w, "Trip", { date: "2027-01-22", endDate: "2027-01-24" });
  add(w, "Night shift", { start: instant("2027-01-19T22:00"), end: instant("2027-01-20T06:00") }, { repeat: { every: "week", until: "2027-01-31" } });
  add(w, "Until midnight", { start: instant("2027-01-28T22:00"), end: instant("2027-01-29T00:00") });
  assert.deepEqual(lines(w), ["01-19–01-20 22:00–06:00 Night shift", "01-22–01-24 Trip", "01-26–01-27 22:00–06:00 Night shift", "01-28 22:00–00:00 Until midnight"]);
});

test("by hand: an event is added, changed and deleted here and now, and each can be undone", (t) => {
  const w = world(t);
  const made = ask(w, "calendar.create", { account: "zirma", calendarId: "zirma", title: " Dentist ", when: at("2027-01-21", "15:00", "16:00"), notes: "Card" });
  assert.deepEqual([made.changed, made.queued, typeof made.undo, on(w, "2027-01-21").id], [true, undefined, "string", made.id]);
  assert.equal(on(w, "2027-01-21").k, made.k);
  assert.equal(on(w, "2027-01-21").recurring, undefined);
  const whole = kept(w);
  assert.equal(change(w, on(w, "2027-01-21"), { title: "Dentist", when: at("2027-01-21", "15:00", "16:00"), location: "" }).changed, false, "as it was already");
  const edited = change(w, on(w, "2027-01-21"), { title: "Dentist, again", when: { date: "2027-01-22", endDate: "2027-01-22" }, location: "Main St", notes: "" });
  assert.deepEqual([edited.id, edited.changed, ...lines(w)], [made.id, true, "01-22 Dentist, again"]);
  const gone = remove(w, on(w, "2027-01-22"));
  assert.deepEqual(lines(w), []);
  undo(w, gone);
  undo(w, edited);
  assert.equal(kept(w), whole);
  undo(w, made);
  assert.deepEqual(lines(w), []);
  assert.equal(listOutbound(w).length, 0);
});

test("only one time: cancelled, or moved and still the same time of the same event", (t) => {
  const w = world(t);
  algebra(w);
  const before = kept(w), { id, recurring } = on(w, "2027-01-20");
  const off = remove(w, on(w, "2027-01-22"), "this");
  const moved = change(w, on(w, "2027-01-20"), { when: at("2027-01-21", "13:00", "14:30") });
  assert.deepEqual(lines(w).slice(0, 3), ["01-18 10:00–11:30 Algebra", "01-21 13:00–14:30 Algebra", "01-25 10:00–11:30 Algebra"]);
  assert.deepEqual([on(w, "2027-01-21").id, on(w, "2027-01-21").recurring, moved.id], [id, recurring, id]);
  // What it is given back follows the event again.
  const back = change(w, on(w, "2027-01-21"), { when: at("2027-01-20", "10:00", "11:30") });
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM calendar_own_changes WHERE cancelled = 0").get()!.n, 0);
  for (const done of [back, moved, off]) undo(w, done);
  assert.equal(kept(w), before);
  assert.throws(() => remove(w, { ...on(w, "2027-01-20"), id: `${id.slice(0, -10)}2027-01-21` }), { code: "missing" }, "not one of its times");
});

test("an event whose every time was cancelled is gone, and undoing the last brings it back", (t) => {
  const w = world(t);
  add(w, "Course", at("2027-01-19", "09:00", "10:00"), { repeat: { every: "week", until: "2027-01-26" } });
  remove(w, on(w, "2027-01-19"));
  const last = remove(w, on(w, "2027-01-26"));
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM calendar_own").get()!.n, 0);
  undo(w, last);
  assert.deepEqual(lines(w), ["01-26 09:00–10:00 Course"]);
});

test("from one time on: another day of the week for those on it, and what is past stays", (t) => {
  const w = world(t);
  algebra(w);
  const before = kept(w), { recurring } = on(w, "2027-01-18");
  const moved = change(w, on(w, "2027-01-27"), { when: at("2027-01-28", "10:00", "11:30"), from: "onwards" });
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-18", "01-20", "01-22", "01-25", "01-28", "01-29", "02-01", "02-04", "02-05"]);
  assert.deepEqual([...new Set(listEvents(w, ...ALL).map((event) => event.recurring))], [recurring], "still one event");
  assert.equal(on(w, "2027-01-28").id, moved.id, "the answer says what that time is now called");
  assert.throws(() => change(w, on(w, "2027-01-28"), { when: at("2027-01-29", "10:00", "11:30"), from: "onwards" }), { code: "exists" });
  assert.throws(() => change(w, on(w, "2027-01-28"), { when: at("2027-02-09", "10:00", "11:30"), from: "onwards" }), { code: "invalid" });
  undo(w, moved);
  assert.equal(kept(w), before);
});

test("from one time on: a new hour, name or place for all of them, but for a time that has its own", (t) => {
  const w = world(t);
  algebra(w, { location: "Room 3" });
  change(w, on(w, "2027-01-29"), { title: "Algebra exam", when: at("2027-01-29", "08:00", "11:00") });
  remove(w, on(w, "2027-02-01"));
  change(w, on(w, "2027-01-25"), { title: "Algebra II", when: at("2027-01-25", "14:00", "15:00"), location: "Room 9", from: "onwards" });
  assert.deepEqual(lines(w), ["01-18 10:00–11:30 Algebra", "01-20 10:00–11:30 Algebra", "01-22 10:00–11:30 Algebra",
    "01-25 14:00–15:00 Algebra II", "01-27 14:00–15:00 Algebra II", "01-29 08:00–11:00 Algebra exam", "02-03 14:00–15:00 Algebra II", "02-05 14:00–15:00 Algebra II"]);
  assert.deepEqual(["2027-01-22", "2027-01-25", "2027-01-29"].map((day) => on(w, day).location), ["Room 3", "Room 9", "Room 9"]);
});

test("from the first time on is the whole event, and it keeps its id", (t) => {
  const w = world(t);
  algebra(w);
  const { id } = on(w, "2027-01-18"), before = kept(w);
  const renamed = change(w, on(w, "2027-01-18"), { title: "Geometry", from: "onwards" });
  assert.deepEqual([renamed.id, lines(w, "Geometry").length, lines(w, "Algebra").length], [id, 9, 0]);
  const gone = remove(w, on(w, "2027-01-18"), "onwards");
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM calendar_own").get()!.n, 0);
  undo(w, gone);
  undo(w, renamed);
  assert.equal(kept(w), before);
});

test("deleted from the middle, it ends at the time before", (t) => {
  const w = world(t);
  algebra(w);
  remove(w, on(w, "2027-01-22"), "this");
  const before = kept(w);
  const gone = remove(w, on(w, "2027-01-25"), "onwards");
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-18", "01-20"]);
  assert.match(w.db.prepare("SELECT repeat FROM calendar_own").get()!.repeat as string, /"until":"2027-01-20"/);
  undo(w, gone);
  assert.equal(kept(w), before);
});

test("an event in several pieces: a change from an early one reaches the later ones, for what was changed", (t) => {
  const w = world(t);
  add(w, "Swim", at("2027-01-20", "07:00", "08:00"), { repeat: { every: "week" } });
  change(w, on(w, "2027-02-10"), { title: "Swim club", when: at("2027-02-12", "07:00", "08:00"), from: "onwards" });
  const pieces = ["01-20 07:00–08:00 Swim", "01-27 07:00–08:00 Swim", "02-03 07:00–08:00 Swim", "02-12 07:00–08:00 Swim club", "02-19 07:00–08:00 Swim club", "02-26 07:00–08:00 Swim club", "03-05 07:00–08:00 Swim club"];
  assert.deepEqual(lines(w), pieces);
  const before = kept(w);
  const later = change(w, on(w, "2027-01-27"), { when: at("2027-01-27", "18:00", "19:30"), from: "onwards" });
  assert.deepEqual(lines(w), [pieces[0], ...pieces.slice(1).map((one) => one.replace("07:00–08:00", "18:00–19:30"))], "the hour, not the day or the name");
  undo(w, later);
  assert.equal(kept(w), before);
  const thursdays = change(w, on(w, "2027-01-27"), { when: at("2027-01-28", "07:00", "08:00"), from: "onwards" });
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-20", "01-28", "02-04", "02-11", "02-18", "02-25", "03-04"], "no week without it, none twice");
  undo(w, thursdays);
  remove(w, on(w, "2027-01-27"), "onwards");
  assert.deepEqual(lines(w), [pieces[0]]);
});

test("moved from one time on to before the time that came before it: that one alone goes there", (t) => {
  const w = world(t);
  algebra(w);
  change(w, on(w, "2027-01-22"), { when: at("2027-01-19", "10:00", "11:30"), from: "onwards" });
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-18", "01-19", "01-20", "01-25", "01-26", "01-27", "02-01", "02-02", "02-03"]);
});

test("the first time of a later piece, moved back past the end of the one before, leaves no two on one day", (t) => {
  const w = world(t);
  add(w, "Swim", at("2027-01-20", "07:00", "08:00"), { repeat: { every: "week" } });
  change(w, on(w, "2027-02-10"), { title: "Swim club", from: "onwards" });
  change(w, on(w, "2027-02-10"), { when: at("2027-02-01", "07:00", "08:00"), from: "onwards" });
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-20", "01-27", "02-01", "02-03", "02-15", "02-22", "03-01"]);
});

test("moved far ahead from there on, it takes the place of what was to come until then, and no more", (t) => {
  const w = world(t);
  add(w, "Swim", at("2027-01-19", "07:00", "08:00"), { repeat: { every: "week" } });
  change(w, on(w, "2027-02-02"), { title: "Swim club", from: "onwards" });
  change(w, on(w, "2027-02-16"), { title: "Swim team", from: "onwards" });
  change(w, on(w, "2027-01-26"), { when: at("2027-02-14", "07:00", "08:00"), from: "onwards" });
  assert.deepEqual(lines(w), ["01-19 07:00–08:00 Swim", "02-14 07:00–08:00 Swim", "02-21 07:00–08:00 Swim team", "02-28 07:00–08:00 Swim team", "03-07 07:00–08:00 Swim team"]);
});

test("the last time, moved past the end from there on, is still there", (t) => {
  const w = world(t);
  algebra(w);
  change(w, on(w, "2027-02-05"), { when: at("2027-02-06", "10:00", "11:30"), from: "onwards" });
  assert.deepEqual(lines(w).slice(-2), ["02-03 10:00–11:30 Algebra", "02-06 10:00–11:30 Algebra"]);
});

test("every other week, every month, every year and every day also change from one time on", (t) => {
  const w = world(t);
  add(w, "Seminar", at("2027-01-21", "16:00", "17:00"), { repeat: { every: "week", interval: 2 } });
  change(w, on(w, "2027-02-04"), { when: at("2027-02-09", "16:00", "17:00"), from: "onwards" });
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-21", "02-09", "02-23"], "the weeks go by the one that was moved");
  add(w, "Rent", { date: "2026-12-31", endDate: "2026-12-31" }, { repeat: { every: "month" } });
  assert.deepEqual(lines(w, "Rent"), ["12-31 Rent", "01-31 Rent"], "February has no 31st");
  change(w, on(w, "2027-01-31"), { when: { date: "2027-02-01", endDate: "2027-02-01" }, from: "onwards" });
  assert.deepEqual(lines(w, "Rent"), ["12-31 Rent", "02-01 Rent", "03-01 Rent"]);
  add(w, "Birthday", { date: "2027-02-14", endDate: "2027-02-14" }, { repeat: { every: "year" } });
  assert.deepEqual(lines(w, "Birthday"), ["02-14 Birthday"]);
  add(w, "Pills", at("2027-01-18", "21:00", "21:15"), { repeat: { every: "day", until: "2027-01-22" } });
  change(w, on(w, "2027-01-20", "Pills"), { when: at("2027-01-20", "20:00", "20:15"), from: "onwards" });
  assert.deepEqual(lines(w, "Pills").map((one) => one.slice(6, 11)), ["21:00", "21:00", "20:00", "20:00", "20:00"]);
});

test("a change is undone as long as nothing changed it since; undone in turn, all of them are", (t) => {
  const w = world(t);
  algebra(w);
  const before = kept(w);
  const first = change(w, on(w, "2027-01-20"), { title: "Algebra quiz" });
  const second = change(w, on(w, "2027-01-25"), { title: "Algebra II", from: "onwards" });
  assert.throws(() => undo(w, first), { code: "changed" });
  assert.equal(lines(w, "Algebra quiz").length, 1, "and nothing of it was undone");
  undo(w, second);
  undo(w, first);
  assert.equal(kept(w), before);
  assert.throws(() => undo(w, first), { code: "changed" }, "once");
  assert.throws(() => ask(w, "calendar.undo", { change: "nothing" }), { code: "missing" });
});

test("a whole timetable accepted at once is one change, undone at once or not at all", (t) => {
  const w = world(t);
  const step = (title: string, day: string) => ({ op: "calendar.add", preview: title, input: { account: "zirma", calendarId: "zirma", calendar: "Zirma", title, when: at(day, "10:00", "11:00"), eventId: `${title.toLowerCase().replace(/[^a-v]/g, "")}00000`, repeat: { every: "week" } } });
  const accept = (steps: ReturnType<typeof step>[]) => {
    const proposal = openProposal(w, { title: "Your timetable?", summary: "", steps, key: `table-${steps.length}`, now: NOW });
    assert.equal(acceptProposal(w, proposal.id, (one) => { applyStep(w, [calendarModule], one); }).state, "executed");
    return proposal.id;
  };
  const both = accept([step("Physics", "2027-01-18"), step("Drama", "2027-01-19")]);
  assert.equal(new Set(lines(w).map((one) => one.slice(-6))).size, 2);
  const renamed = change(w, on(w, "2027-01-19"), { title: "Drama club", from: "onwards" });
  assert.throws(() => ask(w, "calendar.undo", { change: both }), { code: "changed" });
  assert.equal(lines(w, "Physics").length, 7, "all of it stays");
  undo(w, renamed);
  ask(w, "calendar.undo", { change: both });
  assert.equal(kept(w), "[[],[]]");
});

test("an event with long notes for each time is deleted and brought back whole", (t) => {
  const w = world(t);
  add(w, "Course", at("2027-01-18", "10:00", "11:00"), { repeat: { every: "weekday", until: "2027-02-19" }, notes: "\"n\n".repeat(1300) });
  for (const event of listEvents(w, ...ALL)) change(w, event, { notes: `${event.startDate}\n"`.repeat(300) });
  const before = kept(w);
  assert.ok(before.length > 90_000);
  // Longer than the log takes in one event: only an event Google has may be given notes of that length.
  assert.throws(() => change(w, on(w, "2027-01-18"), { notes: "n".repeat(4001) }), { code: "invalid" });
  const gone = remove(w, on(w, "2027-01-18"), "onwards");
  assert.ok(coreEvents(w, { subject: `calendar-change:${gone.undo}` }).events.length > 5, "over several events of the log");
  undo(w, gone);
  assert.equal(kept(w), before);
});

/** Google with one account, `me@example.com`; `down`: it cannot be reached. */
function google(options: { connected?: boolean; down?: boolean; readOnly?: boolean } = {}): GoogleService {
  return {
    accounts: () => (options.connected === false ? [] : [{ email: "zoe@example.com", capabilities: options.readOnly ? ["calRead"] : ["calRead", "calWrite"] }]),
    async session() {
      if (options.down) throw new ServiceError("unavailable", "no network");
      return {
        async send(): Promise<{ status: number; body: Record<string, unknown> }> { throw new Error("no writes in this test"); },
        async get(url) {
          if (url.includes("/calendarList")) return { items: [{ id: "zoe@example.com", summary: "Zoe", primary: true, accessRole: "owner" }, { id: "team", summary: "Team", selected: true, accessRole: "reader" }] };
          const team = url.includes("/calendars/team/");
          return { items: [{ id: team ? "t1" : "a1", summary: team ? "Offsite" : "Standup", organizer: { self: !team }, start: { dateTime: instant("2027-01-20T09:00") }, end: { dateTime: instant("2027-01-20T09:30") } }] };
        },
      };
    },
  };
}

test("whoever has only Google's calendar is shown just what they were: events, colours, accounts", async (t) => {
  const w = world(t);
  assert.deepEqual([snapshotOf(w).sources.map((source) => [source.provider, source.used]), snapshotOf(w).events], [[["zirma", false]], []], "with none connected, only Zirma's own is there, and says it is not in use");
  await syncCalendar(w, { google: google() }, undefined, NOW);
  const before = snapshotOf(w);
  assert.deepEqual(before.sources.map((source) => [source.account, source.calendars.map((calendar) => calendar.k)]), [["zoe@example.com", ["blue", "green"]], ["zirma", ["orange"]]]);
  algebra(w);
  const after = snapshotOf(w);
  assert.deepEqual(after.sources.slice(0, -1), before.sources.slice(0, -1));
  assert.deepEqual([before, after].map((snapshot) => snapshot.sources.at(-1)!.used), [false, true]);
  assert.deepEqual(after.events.filter((event) => event.account !== "zirma"), before.events);
  const propose = assistantTools(w, [calendarModule], () => ({ googleAi: aiOver(google()) })).find((tool) => tool.name === "propose")!;
  splitAnswer(await propose.execute({ title: "Add?", summary: "", calls: [{ tool: "calendar_add", params: { title: "Tea", start: "2027-01-21T15:00" } }] }, new AbortController().signal));
  const { steps } = w.db.prepare("SELECT steps FROM core_proposals").get()!;
  assert.deepEqual(JSON.parse(steps as string).map((step: { input: AddInput }) => [step.input.account, step.input.calendarId]), [["zoe@example.com", "zoe@example.com"]], "a new event still goes to Google");
});

test("a month the mirror does not hold is worked out when it is turned to, and its events can be changed there", async (t) => {
  const w = world(t);
  await syncCalendar(w, { google: google() }, undefined, NOW);
  add(w, "Swim", at("2027-01-20", "07:00", "08:00"), { repeat: { every: "week" }, notes: "Lane 2" });
  add(w, "Exam", at("2027-05-12", "09:00", "12:00"));
  const days = (from: string, to: string) => (runQuery([calendarModule], w, "calendar.days", { from, to }) as { events: CalendarEvent[] }).events;
  const may = () => days("2027-04-26", "2027-06-06").filter((event) => event.startDate.startsWith("2027-05"));
  assert.deepEqual(may().map(line), ["05-05 07:00–08:00 Swim", "05-12 07:00–08:00 Swim", "05-12 09:00–12:00 Exam", "05-19 07:00–08:00 Swim", "05-26 07:00–08:00 Swim"]);
  const [swim, , exam] = may();
  assert.equal(swim.k, on(w, "2027-01-20", "Swim").k);
  assert.notEqual(exam.k, swim.k, "one that is only there has its colour too");
  assert.deepEqual(days("2027-02-22", "2027-03-14").map(line), ["02-24 07:00–08:00 Swim", "03-03 07:00–08:00 Swim", "03-10 07:00–08:00 Swim"], "once each across the mirror's end");
  assert.deepEqual(days("2027-01-18", "2027-01-24").map((event) => event.account), ["zirma"], "Google's are the snapshot's to tell");
  assert.throws(() => days("2027-01-01", "2028-01-01"), { code: "invalid" });

  assert.deepEqual(runQuery([calendarModule], w, "calendar.event", { account: "zirma", id: swim.id }), { notes: "Lane 2" });
  change(w, exam, { when: at("2027-05-13", "09:00", "12:00") });
  const off = remove(w, swim, "onwards");
  assert.deepEqual(may().map(line), ["05-13 09:00–12:00 Exam"]);
  undo(w, off);
  assert.equal(may().length, 5);
  assert.throws(() => ask(w, "calendar.delete", { account: "zirma", id: "zirma:gone0000_2027-05-05" }), { code: "missing" });
  const said = (await listed(w, aiOver(google()), "2027-05-12", "2027-05-13")).text;
  assert.match(said, /07:00–08:00 Swim/);
});

test("with no Google calendar that may be changed, what Zirma proposes goes to its own", async (t) => {
  const w = world(t);
  let googleAi: AiGoogle | undefined;
  const propose = assistantTools(w, [calendarModule], () => ({ googleAi })).find((tool) => tool.name === "propose")!;
  const target = async (title: string, more: object = {}) => {
    splitAnswer(await propose.execute({ title: "Add?", summary: "", calls: [{ tool: "calendar_add", params: { title, start: "2027-01-21T15:00", again: true, ...more } }] }, new AbortController().signal));
    const { steps } = w.db.prepare("SELECT steps FROM core_proposals ORDER BY rowid DESC LIMIT 1").get()!;
    return (JSON.parse(steps as string) as Array<{ input: AddInput }>)[0].input.account;
  };
  assert.equal(await target("Tea"), "zirma", "none connected");
  await syncCalendar(w, { google: google({ readOnly: true }) }, undefined, NOW);
  googleAi = aiOver(google({ readOnly: true }));
  assert.equal(await target("Coffee"), "zirma", "one that is only read");
  await syncCalendar(w, { google: google() }, undefined, NOW);
  googleAi = aiOver(google());
  assert.equal(await target("Juice"), "zoe@example.com");
  assert.equal(await target("Water", { calendar: "Zirma" }), "zirma", "named by the user");
});

test("Google out of reach, or disconnected, leaves Zirma's own calendar as it is", async (t) => {
  const w = world(t);
  await syncCalendar(w, { google: google() }, undefined, NOW);
  algebra(w);
  const own = lines(w);
  await syncCalendar(w, { google: google({ down: true }) }, undefined, NOW);
  assert.deepEqual(lines(w), own);
  assert.equal(change(w, on(w, "2027-01-20"), { title: "Algebra quiz" }).changed, true);
  assert.deepEqual(calendarForTodos(w).sources.map((source) => [source.account, !!source.syncedAt, !!source.error]), [["zoe@example.com", true, true], ["zirma", true, false]]);
  await syncCalendar(w, { google: google({ connected: false }) }, undefined, NOW);
  assert.deepEqual(listEvents(w, ...ALL).map((event) => event.account).filter((account) => account !== "zirma"), []);
  assert.equal(lines(w).length, own.length);
  assert.ok(on(w, "2027-01-20", "Algebra quiz").editable);
});

test("a new month is there after the next pass, which says so only when something changed", async (t) => {
  const w = world(t);
  add(w, "Rent", { date: "2027-01-05", endDate: "2027-01-05" }, { repeat: { every: "month" } });
  assert.deepEqual(lines(w), ["01-05 Rent", "02-05 Rent", "03-05 Rent"]);
  const synced = () => coreEvents(w, { subject: "calendar:zirma" }).events.length;
  await syncCalendar(w, {}, undefined, NOW);
  assert.equal(synced(), 0);
  await syncCalendar(w, {}, undefined, new Date(2027, 1, 1, 0, 3).getTime());
  assert.deepEqual([synced(), ...lines(w)], [1, "02-05 Rent", "03-05 Rent", "04-05 Rent"]);
  await syncCalendar(w, {}, undefined, new Date(2027, 1, 1, 0, 8).getTime());
  assert.equal(synced(), 1);
});

test("the user is in another zone: a class stays at its hour where it is", async (t) => {
  const was = process.env.TZ;
  t.after(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  process.env.TZ = "America/New_York";
  const w = world(t, Date.parse("2027-03-01T13:00:00Z"));
  add(w, "Class", { start: "2027-03-08T15:00:00.000Z", end: "2027-03-08T16:00:00.000Z" }, { repeat: { every: "week", until: "2027-03-22" } });
  assert.deepEqual(lines(w), ["03-08 10:00–11:00 Class", "03-15 10:00–11:00 Class", "03-22 10:00–11:00 Class"], "daylight saving began on the 14th");
  process.env.TZ = "Asia/Shanghai";
  await syncCalendar(w, {}, undefined, Date.now());
  assert.deepEqual(lines(w), ["03-08–03-09 23:00–00:00 Class", "03-15 22:00–23:00 Class", "03-22 22:00–23:00 Class"].map((one) => one.replace("03-08–03-09", "03-08")));
});

test("Zirma proposes to move one time of an event here; changed since, the move is not made", async (t) => {
  const w = world(t);
  algebra(w);
  const propose = async (day: string) => {
    const tool = assistantTools(w, [calendarModule]).find((one) => one.name === "propose")!;
    const said = splitAnswer(await tool.execute({ title: `Move ${day}?`, summary: "", calls: [{ tool: "calendar_move", params: { event: on(w, day).id, start: `${day}T15:00`, end: `${day}T16:00` } }] }, new AbortController().signal)).text;
    assert.match(said, /^Proposed/, said);
    return w.db.prepare("SELECT id FROM core_proposals WHERE state = 'open'").get()!.id as string;
  };
  const accept = (id: string) => acceptProposal(w, id, (step) => { applyStep(w, [calendarModule], step); }).state;
  assert.equal(accept(await propose("2027-01-20")), "executed");
  assert.equal(line(on(w, "2027-01-20")), "01-20 15:00–16:00 Algebra");
  const waiting = await propose("2027-01-22");
  change(w, on(w, "2027-01-22"), { when: at("2027-01-22", "12:00", "13:00") });
  assert.equal(accept(waiting), "stale");
  assert.equal(line(on(w, "2027-01-22")), "01-22 12:00–13:00 Algebra");
});

test("an event elsewhere is changed one time at a time", async (t) => {
  const w = world(t);
  await syncCalendar(w, { google: google() }, undefined, NOW);
  const { account, id } = listEvents(w, ...ALL).find((event) => event.title === "Standup")!;
  assert.throws(() => ask(w, "calendar.edit", { account, id, title: "Stand-up", from: "onwards" }), { code: "invalid" });
  assert.throws(() => ask(w, "calendar.delete", { account, id, from: "onwards" }), { code: "invalid" });
  assert.equal(listOutbound(w).length, 0);
  assert.equal(ask(w, "calendar.edit", { account, id, title: "Stand-up", from: "this" }).changed, true);
});
