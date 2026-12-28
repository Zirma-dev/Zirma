/** What Zirma proposes, as the calendar page draws it: each time of an event that would repeat, also once it was moved
 * by hand (docs/design/own-calendar.md §4.5); and what a yes says it did in Zirma's own calendar. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Proposal, ProposalStep } from "@zirma/protocol";
import { setLocale } from "@zirma/words/dict";
import { proposedEvents } from "../src/pages/calendar/model.ts";
import { doneInCalendar } from "../src/proposalResult.ts";


const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (day: string, from: string, to: string) => ({ start: new Date(`${day}T${from}`).toISOString(), end: new Date(`${day}T${to}`).toISOString() });
const own = { account: "zirma", calendarId: "zirma", calendar: "Zirma" };
const step = (op: string, input: object): ProposalStep => ({ op, input, preview: "" });
const algebra = step("calendar.add", { ...own, title: "Algebra", when: at("2027-01-18", "10:00", "11:30"), repeat: { every: "week", on: ["MO", "WE", "FR"], until: "2027-02-12", skip: ["2027-01-27"] } });
const gym = step("calendar.add", { ...own, title: "Gym", when: at("2027-01-19", "18:00", "19:00") });
const proposal = (steps: ProposalStep[]) => ({ id: "p1", state: "open", stale: false, steps }) as unknown as Proposal;
const drawn = (steps: ProposalStep[], days: { first: string; last: string }, puts: Parameters<typeof proposedEvents>[1]["puts"] = []) =>
  proposedEvents([proposal(steps)], { sources: [], zone, ...days, puts }).filter((event) => event.endDate >= days.first && event.startDate <= days.last);
const clock = (iso?: string) => new Date(iso!).toTimeString().slice(0, 5);

test("a class that would repeat is drawn at each of its times, on whatever days the page shows, and not on a day off", () => {
  const week = drawn([algebra, gym], { first: "2027-01-18", last: "2027-01-24" });
  assert.deepEqual(week.map((event) => [event.startDate, event.title]), [["2027-01-18", "Algebra"], ["2027-01-20", "Algebra"], ["2027-01-22", "Algebra"], ["2027-01-19", "Gym"]]);
  assert.equal(new Set(week.map((event) => event.id)).size, 4, "each can be opened by itself");
  assert.deepEqual(week.map((event) => event.proposed), [
    ...["2027-01-18", "2027-01-20", "2027-01-22"].map((day) => ({ id: "p1", step: 0, steps: 2, day })), { id: "p1", step: 1, steps: 2 },
  ]);
  assert.deepEqual(drawn([algebra], { first: "2027-01-25", last: "2027-01-31" }).map((event) => event.startDate), ["2027-01-25", "2027-01-29"]);
  assert.deepEqual(drawn([algebra], { first: "2027-02-15", last: "2027-02-21" }), []);
});

test("one of its times put elsewhere moves the others at once, by the same rule as the home node; one it will refuse stays", () => {
  const days = { first: "2027-01-18", last: "2027-01-24" };
  const later = { proposal: "p1", step: 0, day: "2027-01-20", when: at("2027-01-20", "13:00", "14:30") };
  assert.deepEqual(drawn([algebra], days, [later]).map((event) => [event.startDate.slice(8), clock(event.start)]), [["18", "13:00"], ["20", "13:00"], ["22", "13:00"]]);
  const thursday = { ...later, when: at("2027-01-21", "13:00", "14:30") };
  assert.deepEqual(drawn([algebra], days, [later, thursday]).map((event) => event.startDate.slice(8)), ["18", "21", "22"]);
  assert.deepEqual(drawn([algebra], days, [{ ...later, when: at("2027-01-22", "10:00", "11:30") }]).map((event) => event.startDate.slice(8)), ["18", "20", "22"]);
  assert.deepEqual(drawn([algebra, gym], days, [{ proposal: "p1", step: 1, when: at("2027-01-21", "18:00", "19:00") }]).at(-1)!.startDate, "2027-01-21");
});

test("a yes says what it did in Zirma's own calendar, and nothing of what went elsewhere", () => {
  setLocale("en");
  assert.equal(doneInCalendar([algebra]), "Added “Algebra”");
  assert.equal(doneInCalendar([algebra, gym]), "Added 2 events");
  assert.equal(doneInCalendar([algebra, step("calendar.delete", { account: "zirma", id: "zirma:a_2027-01-20" })]), "Changed your calendar");
  assert.equal(doneInCalendar([step("calendar.add", { account: "me@example.com", title: "Review" }), step("mail.send", { account: "me@example.com" })]), null);
});
