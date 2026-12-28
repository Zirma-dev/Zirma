import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { CORE_MIGRATIONS, openWorld } from "@zirma/core";
import { invokeOp, type RouteRequest } from "@zirma/module-kit";
import { calendarModule } from "../src/index.ts";
import { fileOf, type FileEvent } from "../src/ics.ts";
import { listEvents } from "../src/index.ts";

const NOW = Date.UTC(2027, 0, 18, 13);
const NY = "America/New_York";
const event = (fields: Partial<FileEvent>): FileEvent => ({ id: "class0001", title: "Algebra", walls: { starts: "2027-01-20T10:00", ends: "2027-01-20T11:30" }, zone: NY, rule: null, location: null, notes: null, changes: [], ...fields });
/** The file's lines, those that were folded whole again. */
const linesOf = (...events: FileEvent[]) => fileOf("Zirma", events, NOW).replace(/\r\n /g, "").split("\r\n");
/** The first event of the file, or the one at `n`, without its zone's part. */
const eventLines = (lines: string[], n = 0) => {
  const start = lines.flatMap((line, index) => (line === "BEGIN:VEVENT" ? [index] : []))[n];
  return lines.slice(start + 1, lines.indexOf("END:VEVENT", start));
};

test("a class: its rule, its holidays, one time gone and one moved", () => {
  const lines = linesOf(event({
    rule: { every: "week", on: ["MO", "WE", "FR"], until: "2027-05-07" }, location: "Room 3", notes: "Bring the book",
    changes: [{ day: "2027-01-22", now: null }, { day: "2027-02-01", now: { title: "Algebra", walls: { starts: "2027-02-02T14:00", ends: "2027-02-02T15:30" }, location: "Hall", notes: "Bring the book" } }, { day: "2027-03-15", now: null }],
  }));
  assert.deepEqual(eventLines(lines), [
    "UID:class0001@zirma", "DTSTAMP:20270118T130000Z",
    // The last day ends at midnight in summer time: 03:59:59 UTC the day after.
    "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270508T035959Z", `EXDATE;TZID=${NY}:20270122T100000,20270315T100000`,
    `DTSTART;TZID=${NY}:20270120T100000`, `DTEND;TZID=${NY}:20270120T113000`, "SUMMARY:Algebra", "LOCATION:Room 3", "DESCRIPTION:Bring the book",
  ]);
  assert.deepEqual(eventLines(lines, 1), [
    "UID:class0001@zirma", "DTSTAMP:20270118T130000Z", `RECURRENCE-ID;TZID=${NY}:20270201T100000`,
    `DTSTART;TZID=${NY}:20270202T140000`, `DTEND;TZID=${NY}:20270202T153000`, "SUMMARY:Algebra", "LOCATION:Hall", "DESCRIPTION:Bring the book",
  ]);
  assert.deepEqual([lines[0], lines.at(-2), lines.at(-1)], ["BEGIN:VCALENDAR", "END:VCALENDAR", ""]);
});

test("whole days are dates, and the last one is the day after", () => {
  const lines = linesOf(event({ title: "Trip", walls: { starts: "2027-02-10", ends: "2027-02-12" }, rule: { every: "year", until: "2030-02-28" }, changes: [{ day: "2028-02-10", now: null }] }));
  assert.deepEqual(eventLines(lines).slice(2), ["RRULE:FREQ=YEARLY;UNTIL=20300228", "EXDATE;VALUE=DATE:20280210", "DTSTART;VALUE=DATE:20270210", "DTEND;VALUE=DATE:20270213", "SUMMARY:Trip"]);
  assert.ok(!lines.includes("BEGIN:VTIMEZONE"), "no clock is needed");
});

test("the zone says when its clock changes, as long as the events go on", () => {
  const zone = (one: FileEvent) => { const lines = linesOf(one); return lines.slice(lines.indexOf("BEGIN:VTIMEZONE") + 1, lines.indexOf("END:VTIMEZONE")); };
  assert.deepEqual(zone(event({ rule: { every: "week", on: ["WE"], until: "2027-12-15" } })), [
    `TZID:${NY}`, "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0500", "END:STANDARD",
    "BEGIN:DAYLIGHT", "DTSTART:20270314T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:20271107T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD",
  ]);
  // One that begins in summer time, in a zone half an hour off, south of the equator.
  assert.deepEqual(zone(event({ zone: "Australia/Adelaide", rule: { every: "week", on: ["WE"], until: "2027-04-30" } })), [
    "TZID:Australia/Adelaide", "BEGIN:DAYLIGHT", "DTSTART:19700101T000000", "TZOFFSETFROM:+1030", "TZOFFSETTO:+1030", "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:20270404T030000", "TZOFFSETFROM:+1030", "TZOFFSETTO:+0930", "END:STANDARD",
  ]);
  assert.deepEqual(zone(event({ zone: "Asia/Shanghai" })), ["TZID:Asia/Shanghai", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0800", "TZOFFSETTO:+0800", "END:STANDARD"]);
  // For good: ten years of changes, two a year.
  const dates = zone(event({ rule: { every: "day" } })).filter((line) => line.startsWith("RDATE:")).map((line) => line.split(",").length);
  assert.deepEqual(dates, [9, 9]);
});

test("words are written so that nothing in them reads as the file's own", () => {
  const text = fileOf("Zirma", [event({ title: "Maths; part 1, \\ and more", notes: `First line\r\nSecond\tline\n${"€".repeat(60)}\nEND:VEVENT` })], NOW);
  const lines = text.replace(/\r\n /g, "").split("\r\n");
  assert.ok(lines.includes("SUMMARY:Maths\\; part 1\\, \\\\ and more"));
  assert.ok(lines.includes(`DESCRIPTION:First line\\nSecond line\\n${"€".repeat(60)}\\nEND:VEVENT`));
  assert.equal(lines.filter((line) => line === "END:VEVENT").length, 1);
  for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(!text.replace(/\r\n/g, "").includes("\n"));
});

test("an hour that the clock's change turns around says how long it lasts", () => {
  // From the first half past one of the night to the second one's quarter past.
  assert.ok(eventLines(linesOf(event({ walls: { starts: "2027-11-07T01:30", ends: "2027-11-07T01:15" } }))).includes("DURATION:PT45M"));
});

test("the file has all that is kept, on days the page does not hold too, and no other calendar's events", (t: TestContext) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2027, 0, 18, 8).getTime() });
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
  t.after(() => w.close());
  let n = 0;
  const ask = (op: string, input: Record<string, unknown>) => invokeOp(w, [calendarModule], { op, requestId: `file-${n++}`, input });
  const at = (day: string, from: string, to: string) => ({ start: new Date(`${day}T${from}`).toISOString(), end: new Date(`${day}T${to}`).toISOString() });
  const create = (title: string, when: object, more: object = {}) => ask("calendar.create", { account: "zirma", calendarId: "zirma", title, when, ...more });
  create("Algebra", at("2027-01-18", "10:00", "11:30"), { repeat: { every: "week", on: ["MO", "WE"], until: "2027-06-30" }, location: "Room 3" });
  create("Birthday", { date: "2028-04-02", endDate: "2028-04-02" });
  const time = (day: string) => listEvents(w, day, day).find((one) => one.title === "Algebra")!;
  ask("calendar.delete", { account: "zirma", id: time("2027-01-20").id });
  ask("calendar.edit", { account: "zirma", id: time("2027-01-25").id, title: "Algebra test" });
  ask("calendar.edit", { account: "zirma", id: time("2027-02-03").id, location: "Room 9", from: "onwards" });

  const route = calendarModule.routes!.find((one) => one.path === "/api/calendar/export")!;
  assert.deepEqual([route.method, route.access], ["GET", "device"]);
  const answer = route.handle({ world: w } as RouteRequest<unknown>) as { status: number; headers: Record<string, string>; bytes: Uint8Array };
  assert.deepEqual([answer.status, answer.headers["Content-Type"], answer.headers["Content-Disposition"]], [200, "text/calendar; charset=utf-8", 'attachment; filename="Zirma.ics"']);
  const lines = new TextDecoder().decode(answer.bytes).replace(/\r\n /g, "").split("\r\n");
  const said = (start: string) => lines.filter((line) => line.startsWith(start)).map((line) => line.slice(start.length));
  assert.deepEqual(said("SUMMARY:"), ["Algebra", "Algebra test", "Algebra", "Birthday"]);
  assert.deepEqual(said("LOCATION:"), ["Room 3", "Room 3", "Room 9"]);
  assert.deepEqual(said("RRULE:").map((rule) => rule.replace(/T\d+Z$/, "")).length, 2);
  assert.equal(said("EXDATE").length, 1);
  assert.equal(said("RECURRENCE-ID").length, 1);
  assert.equal(new Set(said("UID:")).size, 3, "each piece goes by its own name");
});
