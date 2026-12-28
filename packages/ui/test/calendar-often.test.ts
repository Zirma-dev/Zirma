import assert from "node:assert/strict";
import { test } from "node:test";
import { byWeek, daysOn, draftAsked, ONCE, pressDay, shownEvents, type Draft } from "../src/pages/calendar/model.ts";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** A new event on Tuesday 2027-01-19, ten to half past eleven. */
const draft = (often: Partial<Draft["often"]> = {}, more: Partial<Draft> = {}): Draft => ({
  account: "zirma", calendarId: "zirma", title: "Algebra", allDay: false, date: "2027-01-19", endDate: "2027-01-19", start: "10:00", end: "11:30", span: 0,
  often: { ...ONCE, ...often }, location: "", notes: "", notesWere: "", ...more,
});
const at = (day: string) => ({ start: new Date(`${day}T10:00`).toISOString(), end: new Date(`${day}T11:30`).toISOString() });

test("an event that is on once asks for no repeat", () => {
  assert.deepEqual(draftAsked(draft(), zone), { when: at("2027-01-19") });
  assert.equal(draftAsked(draft({ every: "week" }, { start: "" }), zone), null);
});

test("each choice is the repeat it names", () => {
  const repeat = (often: Partial<Draft["often"]>) => draftAsked(draft(often), zone)!.repeat;
  assert.deepEqual(repeat({ every: "day" }), { every: "day" });
  assert.deepEqual(repeat({ every: "weekday", until: "2027-02-05" }), { every: "weekday", until: "2027-02-05" });
  assert.deepEqual(repeat({ every: "week" }), { every: "week", on: ["TU"] });
  assert.deepEqual(repeat({ every: "weeks", on: ["TU", "TH"] }), { every: "week", on: ["TU", "TH"], interval: 2 });
  // Days pressed for a week are not a month's.
  assert.deepEqual(repeat({ every: "month", on: ["TU"] }), { every: "month" });
  assert.deepEqual([byWeek({ ...ONCE, every: "weeks" }), byWeek({ ...ONCE, every: "year" })], [true, false]);
});

test("the days follow the date until one is pressed, and one always stays", () => {
  assert.deepEqual(daysOn(draft({ every: "week" }, { date: "2027-01-21" })), ["TH"]);
  assert.deepEqual(pressDay(draft({ every: "week" }), "MO"), ["MO", "TU"]);
  assert.deepEqual(pressDay(draft({ every: "week", on: ["MO", "TU"] }), "TU"), ["MO"]);
  assert.deepEqual(pressDay(draft({ every: "week", on: ["MO"] }), "MO"), ["MO"]);
});

test("a date that is none of its days is not when it begins, and it is drawn at each time it has", () => {
  const often = { every: "week", on: ["MO", "WE", "FR"], until: "2027-01-27" } as const;
  assert.deepEqual(draftAsked(draft({ ...often, on: [...often.on] }), zone)!.when, at("2027-01-20"));
  const { shown } = shownEvents([], { draft: draft({ ...often, on: [...often.on] }), targets: [], hidden: new Set(), zone, first: "2027-01-18", last: "2027-01-31" });
  assert.deepEqual(shown.map((event) => [event.startDate, event.draft]), [["2027-01-20", true], ["2027-01-22", true], ["2027-01-25", true], ["2027-01-27", true]]);
  assert.equal(new Set(shown.map((event) => event.id)).size, 4);
  // No Monday is left before its last day.
  assert.equal(draftAsked(draft({ every: "week", on: ["MO"], until: "2027-01-20" }), zone), null);
});
