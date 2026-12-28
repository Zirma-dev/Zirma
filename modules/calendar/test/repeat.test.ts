import assert from "node:assert/strict";
import { test } from "node:test";
import { beginning, carried, daysBetween, instantOf, isOn, nextDay, plusDays, ruleOf, shifted, spanOf, timesOf, wallAt, wallsIn, weekdayOf, whenOf, type Asked, type Repeat } from "../src/repeat.ts";

const NY = "America/New_York";
/** The days an event asked for like this is on, its first time on or after `start`. */
function days(repeat: Repeat, start: string, to: string): string[] {
  const rule = ruleOf(repeat, start);
  return daysBetween(rule, nextDay({ ...rule, interval: 1 }, start, start)!, start, to);
}

test("days and weekdays are counted by the calendar, whatever zone this runs in", () => {
  assert.equal(plusDays("2027-02-28", 1), "2027-03-01");
  assert.equal(plusDays("2027-01-01", -1), "2026-12-31");
  assert.deepEqual(["2027-01-18", "2027-01-24", "1969-12-31"].map(weekdayOf), ["MO", "SU", "WE"]);
});

test("Monday, Wednesday and Friday are one rule", () => {
  assert.deepEqual(days({ every: "week", on: ["FR", "MO", "WE"] }, "2027-01-18", "2027-01-31"),
    ["2027-01-18", "2027-01-20", "2027-01-22", "2027-01-25", "2027-01-27", "2027-01-29"]);
  assert.deepEqual(ruleOf({ every: "week", on: ["FR", "MO", "WE"] }, "2027-01-18").on, ["MO", "WE", "FR"], "kept in the week's order");
});

test("a week with no days named is on the first time's own; weekdays leave out the weekend", () => {
  assert.deepEqual(days({ every: "week" }, "2027-01-19", "2027-02-02"), ["2027-01-19", "2027-01-26", "2027-02-02"]);
  assert.deepEqual(days({ every: "weekday" }, "2027-01-21", "2027-01-26"), ["2027-01-21", "2027-01-22", "2027-01-25", "2027-01-26"]);
  assert.deepEqual(days({ every: "day" }, "2027-01-30", "2027-02-01"), ["2027-01-30", "2027-01-31", "2027-02-01"]);
});

test("every other week keeps its weeks across the end of the year, and counts them from Monday", () => {
  assert.deepEqual(days({ every: "week", interval: 2, on: ["TH"] }, "2026-12-17", "2027-02-01"), ["2026-12-17", "2026-12-31", "2027-01-14", "2027-01-28"]);
  // Sunday ends the week its Monday began: the Monday after it is in a week left out.
  assert.deepEqual(days({ every: "week", interval: 2, on: ["MO", "SU"] }, "2027-01-24", "2027-02-10"), ["2027-01-24", "2027-02-01", "2027-02-07"]);
});

test("a month without the 31st, and a year without 29 February, are left out", () => {
  assert.deepEqual(days({ every: "month" }, "2027-01-31", "2027-08-31"), ["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31", "2027-08-31"]);
  assert.deepEqual(days({ every: "year" }, "2028-02-29", "2036-12-31"), ["2028-02-29", "2032-02-29", "2036-02-29"]);
  assert.equal(nextDay({ every: "year" }, "2096-02-29", "2096-03-01"), "2104-02-29", "2100 has none");
});

test("a start that is not on the rule moves to the first day that is, also when only some weeks count", () => {
  assert.equal(days({ every: "week", on: ["MO", "WE", "FR"] }, "2027-01-19", "2027-01-31")[0], "2027-01-20");
  assert.deepEqual(days({ every: "week", interval: 2, on: ["MO"] }, "2027-01-23", "2027-02-28"), ["2027-01-25", "2027-02-08", "2027-02-22"]);
});

test("the last day counts, and there is nothing after it", () => {
  const rule = ruleOf({ every: "week", until: "2027-02-02" }, "2027-01-19");
  assert.deepEqual(daysBetween(rule, "2027-01-19", "2027-01-01", "2027-12-31"), ["2027-01-19", "2027-01-26", "2027-02-02"]);
  assert.equal(nextDay(rule, "2027-01-19", "2027-02-03"), null);
  assert.equal(isOn(rule, "2027-01-19", "2027-02-09"), false);
});

test("ten o'clock stays ten o'clock when the clocks change", () => {
  // Daylight saving begins on 2027-03-14 and ends on 2027-11-07 in New York.
  assert.equal(new Date(instantOf("2027-03-12T10:00", NY)).toISOString(), "2027-03-12T15:00:00.000Z");
  assert.equal(new Date(instantOf("2027-03-15T10:00", NY)).toISOString(), "2027-03-15T14:00:00.000Z");
  assert.equal(new Date(instantOf("2027-11-08T10:00", NY)).toISOString(), "2027-11-08T15:00:00.000Z");
  for (const zone of [NY, "Europe/London", "Asia/Shanghai", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Kiritimati", "UTC"]) {
    for (const wall of ["2027-01-01T00:00", "2027-06-30T23:59", "2027-03-28T12:00", "2027-04-04T12:00", "2027-10-03T12:00"]) {
      assert.equal(wallAt(instantOf(wall, zone), zone), wall, `${wall} in ${zone}`);
    }
  }
});

test("a time the clock skips is an hour later, and one it shows twice is the first", () => {
  assert.equal(new Date(instantOf("2027-03-14T02:30", NY)).toISOString(), "2027-03-14T07:30:00.000Z", "3:30 in the new time");
  assert.equal(new Date(instantOf("2027-11-07T01:30", NY)).toISOString(), "2027-11-07T05:30:00.000Z", "still daylight time");
});

test("an event across a change of the clock never ends before it starts", () => {
  const minutes = (starts: string, ends: string) => { const { start, end } = spanOf({ starts, ends }, NY); return (end - start) / 60_000; };
  assert.equal(minutes("2027-03-14T02:30", "2027-03-14T03:00"), 30, "2:30 is 3:30 that day, so it ends at 4");
  assert.equal(minutes("2027-03-14T01:30", "2027-03-14T03:30"), 60, "the hour that is not there");
  assert.equal(minutes("2027-11-07T01:45", "2027-11-07T01:15"), 30, "into the second 1:15");
  assert.equal(minutes("2027-01-20T23:00", "2027-01-21T01:00"), 120);
});

test("moving a time by days keeps its clock and its length", () => {
  assert.deepEqual(shifted({ starts: "2027-01-31T23:00", ends: "2027-02-01T01:00" }, 28), { starts: "2027-02-28T23:00", ends: "2027-03-01T01:00" });
  assert.deepEqual(shifted({ starts: "2027-01-31", ends: "2027-02-02" }, 1), { starts: "2027-02-01", ends: "2027-02-03" });
});

const asked = (day: string, repeat: Repeat, from = "10:00", to = "11:30"): Asked => ({ when: whenOf({ starts: `${day}T${from}`, ends: `${day}T${to}` }, NY), repeat });
/** An asked event as its first time, by New York's clock, and the days it is on up to `to`. */
const told = (event: Asked, to: string) => [wallsIn(event.when, NY).starts, timesOf(event, NY, "2027-01-01", to).map((time) => time.day.slice(5)).join(" ")];

test("a new event begins on the first day it has, a day off is not one, and one with none is nothing", () => {
  const week: Repeat = { every: "week", on: ["MO", "WE"], skip: ["2027-01-20"], until: "2027-02-01" };
  const first = beginning(asked("2027-01-19", week), NY)!;
  assert.deepEqual(told(first, "2027-03-01"), ["2027-01-25T10:00", "01-25 01-27 02-01"]);
  assert.deepEqual(beginning(first, NY), first);
  // Every other week from the week asked for, also when the first of them is a day off.
  assert.deepEqual(told(beginning(asked("2027-01-19", { ...week, interval: 2, until: "2027-02-20" }), NY)!, "2027-03-01"), ["2027-02-01T10:00", "02-01 02-03 02-15 02-17"]);
  assert.equal(beginning(asked("2027-01-19", { every: "week", on: ["WE"], skip: ["2027-01-20"], until: "2027-01-26" }), NY), null);
});

test("each time of a new event is at its hour, on both sides of a change of the clock", () => {
  const times = timesOf(asked("2027-03-08", { every: "week", on: ["MO"] }), NY, "2027-03-08", "2027-03-15");
  assert.deepEqual(times.map(({ day, when }) => [day, wallsIn(when, NY).starts]), [["2027-03-08", "2027-03-08T10:00"], ["2027-03-15", "2027-03-15T10:00"]]);
  // One that runs past midnight touches the day after.
  assert.deepEqual(timesOf({ when: whenOf({ starts: "2027-01-18T22:00", ends: "2027-01-19T01:00" }, NY), repeat: { every: "week" } }, NY, "2027-01-26", "2027-01-26").map((time) => time.day), ["2027-01-25"]);
});

test("one of its times put elsewhere: the hour is for all, the day for those on that day of the week", () => {
  const three = asked("2027-01-18", { every: "week", on: ["MO", "WE", "FR"], until: "2027-01-29" });
  const put = (event: Asked, from: string, day: string, at = "10:00", to = "11:30") => carried(event, NY, from, whenOf({ starts: `${day}T${at}`, ends: `${day}T${to}` }, NY));
  const now = (event: ReturnType<typeof put>) => (typeof event === "string" ? event : told(event, "2027-02-05"));
  assert.deepEqual(now(put(three, "2027-01-27", "2027-01-27", "14:00", "15:00")), ["2027-01-18T14:00", "01-18 01-20 01-22 01-25 01-27 01-29"]);
  assert.deepEqual(now(put(three, "2027-01-27", "2027-01-28")), ["2027-01-18T10:00", "01-18 01-21 01-22 01-25 01-28 01-29"]);
  assert.deepEqual(now(put(three, "2027-01-25", "2027-01-26")), ["2027-01-19T10:00", "01-19 01-20 01-22 01-26 01-27 01-29"], "its first time goes along");
  assert.deepEqual(now(put(three, "2027-01-29", "2027-01-30")), ["2027-01-18T10:00", "01-18 01-20 01-23 01-25 01-27 01-30"], "the time in hand is never past the end");
  assert.equal(put(three, "2027-01-27", "2027-01-29"), "taken");
  assert.equal(put(three, "2027-01-20", "2027-01-28"), "far");
  assert.deepEqual(now(put(asked("2027-01-18", { every: "week", until: "2027-02-01" }), "2027-01-25", "2027-01-27")), ["2027-01-20T10:00", "01-20 01-27"]);
  assert.deepEqual(now(put(asked("2027-01-18", { every: "month" }), "2027-01-18", "2027-01-20")), ["2027-01-20T10:00", "01-20"]);
  assert.deepEqual(now(put(asked("2027-02-01", { every: "day", until: "2027-02-03" }), "2027-02-02", "2027-02-03", "08:00", "09:00")), ["2027-02-01T08:00", "02-01 02-02 02-03"], "every day stays every day");
});
