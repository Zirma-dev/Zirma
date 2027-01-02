/** What a run may propose for events that repeat and for Zirma's own calendar: how
 * it is said, what the user reads before they say yes, and what is there after. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { acceptProposal, CORE_MIGRATIONS, listOpenProposals, listOutbound, openWorld, splitAnswer, updateSettings, type World } from "@zirma/core";
import { applyStep, assistantTools, deliverQueued, invokeOp, type GoogleService } from "@zirma/module-kit";
import { calendarModule, listEvents, syncCalendar, type CalendarEvent } from "../src/index.ts";
import type { AddInput } from "../src/write.ts";
import { aiOver, listed, type AiGoogle } from "./google-ai.ts";

/** 2027-01-18, a Monday: the mirror holds 2026-12-25 to 2027-03-07. */
const NOW = new Date(2027, 0, 18, 8, 0).getTime();
const signal = new AbortController().signal;
function world(t: TestContext): World {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
  t.after(() => w.close());
  return w;
}
const instant = (local: string) => new Date(local).toISOString();
const at = (day: string, from: string, to: string) => ({ start: instant(`${day}T${from}`), end: instant(`${day}T${to}`) });
let requests = 0;
const ask = (w: World, op: string, input: Record<string, unknown>) => invokeOp(w, [calendarModule], { op, requestId: `say-${requests++}`, input }).result;
const clock = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
const line = (event: CalendarEvent) => `${event.startDate.slice(5)}${event.allDay ? "" : ` ${clock(event.start!)}–${clock(event.end!)}`} ${event.title}${event.location ? ` @${event.location}` : ""}`;
const lines = (w: World, title?: string) => listEvents(w, "0000-01-01", "9999-12-31").filter((event) => event.account === "zirma" && (!title || event.title === title)).map(line);
const on = (w: World, day: string) => listEvents(w, day, day).find((event) => event.account === "zirma")!;

type Call = [tool: string, params: Record<string, unknown>];
/** What the run is answered when it proposes these. */
/** Google as Zirma's AI reaches it in a world that is connected to one. */
const connected = new WeakMap<World, AiGoogle>();
async function connect(w: World, service: GoogleService): Promise<AiGoogle> {
  await syncCalendar(w, { google: service }, undefined, NOW);
  const googleAi = aiOver(service);
  connected.set(w, googleAi);
  return googleAi;
}
const said = async (w: World, ...calls: Call[]) => splitAnswer(await assistantTools(w, [calendarModule], () => ({ googleAi: connected.get(w) })).find((tool) => tool.name === "propose")!
  .execute({ title: "Calendar?", summary: "As you said.", calls: calls.map(([tool, params]) => ({ tool, params })) }, signal)).text;
async function propose(w: World, ...calls: Call[]) {
  const text = await said(w, ...calls);
  assert.match(text, /^Proposed/, text);
  return listOpenProposals(w).find((proposal) => proposal.title === "Calendar?")!;
}
const accept = (w: World, id: string) => acceptProposal(w, id, (step) => { applyStep(w, [calendarModule], step); }, { expectedUpdatedAt: listOpenProposals(w).find((proposal) => proposal.id === id)!.updatedAt }).state;
const algebra: Call = ["calendar_add", { title: "Algebra", start: "2027-01-19T10:00", end: "2027-01-19T11:30", repeat: "week", on: ["FR", "MO", "WE"], until: "2027-02-12", skip: ["2027-02-01/2027-02-05"], location: "Room 3" }];

/** A Google Calendar with one meeting at 10:30 on 2027-01-27, and what was sent to it. */
function google() {
  const sent: Array<{ method: string; body: { recurrence?: string[]; start?: unknown } }> = [];
  const service: GoogleService = {
    accounts: () => [{ email: "zoe@example.com", capabilities: ["calRead", "calWrite"] }],
    async session() {
      return {
        async get(url) {
          return url.includes("/calendarList") ? { items: [{ id: "zoe@example.com", summary: "Zoe", primary: true, accessRole: "owner" }] }
            : { items: [{ id: "review", etag: "\"e1\"", summary: "Review", start: { dateTime: instant("2027-01-27T10:30") }, end: { dateTime: instant("2027-01-27T11:00") }, organizer: { self: true } }] };
        },
        async send(method, _url, body) { sent.push({ method, body: body as object }); return { status: 200, body: {} }; },
      };
    },
  };
  return { service, sent };
}

test("a class said once is one step that says all of it, and one yes puts every time of it in", async (t) => {
  const w = world(t);
  const { id, steps } = await propose(w, algebra);
  assert.deepEqual(steps.map((step) => step.preview), ["Add “Algebra” to Zirma: Wed, Jan 20 10:00–11:30 at Room 3, repeating every Mon, Wed and Fri until 2027-02-12, except Feb 1–Feb 5"], "it was said for a Tuesday: it begins on the Wednesday");
  assert.equal(accept(w, id), "executed");
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-20", "01-22", "01-25", "01-27", "01-29", "02-08", "02-10", "02-12"]);
  assert.match((await listed(w, null, "2027-01-20", "2027-01-20")).text, /10:00–11:30 Algebra \(Room 3; repeats\) \[zirma:/);
  ask(w, "calendar.undo", { change: id });
  assert.deepEqual(lines(w), [], "a proposal is undone as a whole, by its own id");
});

test("what was not said is in the step: no last day; every other week, every year and one day off are in it too", async (t) => {
  const w = world(t);
  const { steps } = await propose(w,
    ["calendar_add", { title: "Seminar", start: "2027-01-21T15:00", repeat: "week", every_weeks: 2, on: ["TH"] }],
    ["calendar_add", { title: "Standup", start: "2027-01-19T09:00", end: "2027-01-19T09:15", repeat: "weekday", skip: ["2027-01-20"] }],
    ["calendar_add", { title: "Ada's birthday", date: "2027-01-23", repeat: "year" }],
    ["calendar_add", { title: "Lab", start: "2027-01-19T18:00", on: ["TU"] }]);
  assert.deepEqual(steps.map((step) => step.preview.replace(/^.*?: /, "")), [
    "Thu, Jan 21 15:00–16:00, repeating every 2 weeks on Thu, no last day given",
    "Tue, Jan 19 09:00–09:15, repeating every weekday, no last day given, except Jan 20",
    "Sat, Jan 23, repeating yearly",
    "Tue, Jan 19 18:00–19:00, repeating every Tue, no last day given",
  ]);
});

test("a repeat that makes no sense is not proposed, and the run is told why", async (t) => {
  const w = world(t);
  const refused = async (params: object) => { const text = await said(w, ["calendar_add", { title: "Class", start: "2027-01-19T10:00", ...params }]); assert.doesNotMatch(text, /^Proposed/); return text; };
  assert.match(await refused({ repeat: "week", on: ["MO"], until: "2027-01-24" }), /would have no times/);
  assert.match(await refused({ repeat: "week", until: "2027-01-26", skip: ["2027-01-19/2027-01-26"] }), /would have no times/);
  assert.match(await refused({ repeat: "month", on: ["MO"] }), /go with repeat week/);
  assert.match(await refused({ skip: ["2027-01-20"] }), /only for an event that repeats/);
  assert.match(await refused({ repeat: "week", skip: ["2027-02-05/2027-02-01"] }), /no such days/);
  assert.match(await refused({ repeat: "week", skip: ["2027-02-01/2029-02-01"] }), /not for when it has ended/);
  assert.equal(listOpenProposals(w).length, 0);
});

test("every time is looked at for what it runs into: the first is named, and how many there are", async (t) => {
  const w = world(t);
  await connect(w, google().service);
  const once = await propose(w, ["calendar_add", { ...algebra[1], calendar: "Zirma" }]);
  assert.match(once.steps[0].preview, / \(overlaps “Review” 10:30–11:00 on Wed, Jan 27\)$/);
  accept(w, once.id);
  const often = await propose(w, ["calendar_add", { title: "Gym", start: "2027-01-19T11:00", end: "2027-01-19T12:00", repeat: "day", until: "2027-06-30", calendar: "Zirma" }]);
  assert.match(often.steps[0].preview, / \(overlaps “Algebra” 10:00–11:30 on Wed, Jan 20, 8 times up to 2027-03-07\)$/);
});

test("Google is told the same: which days, every how many weeks, and the days left out", async (t) => {
  const w = world(t), { service, sent } = google(), googleAi = await connect(w, service);
  const { id } = await propose(w, ["calendar_add", { ...algebra[1], every_weeks: 2 }], ["calendar_add", { title: "Day off", date: "2027-01-22", repeat: "week", skip: ["2027-01-29", "2027-01-30"] }], ["calendar_add", { title: "Standup", start: "2027-01-20T09:00", repeat: "weekday" }]);
  accept(w, id);
  await deliverQueued(w, calendarModule, { google: service, googleAi }, signal);
  const made = googleAi.changes().map(({ params }) => params as { recurrenceData: string[]; startTime: string; timeZone: string });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [rule, out] = made[0].recurrenceData;
  assert.match(rule, /^RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;UNTIL=2027021[23]T\d{6}Z$/);
  assert.equal(out, `EXDATE;TZID=${zone}:20270201T100000,20270203T100000,20270205T100000`);
  assert.deepEqual([made[0].startTime, made[0].timeZone], ["2027-01-20T10:00:00", zone]);
  assert.deepEqual(made[1].recurrenceData, ["RRULE:FREQ=WEEKLY", "EXDATE;VALUE=DATE:20270129"]);
  assert.deepEqual(made[2].recurrenceData, ["RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"]);
  assert.deepEqual(sent, []);
});

test("one time of a class, or all from then on: changed and deleted as the step says, and undone", async (t) => {
  const w = world(t);
  accept(w, (await propose(w, algebra)).id);
  const before = lines(w);
  const after = async (call: Call, preview: string, changed: string[]) => {
    const { id, steps: [step] } = await propose(w, call);
    assert.equal(step.preview, preview);
    assert.equal(accept(w, id), "executed");
    assert.deepEqual(lines(w), changed);
    ask(w, "calendar.undo", { change: id });
    assert.deepEqual(lines(w), before);
    return step;
  };
  const wed = on(w, "2027-01-27").id;
  const but = (change: (one: string) => string | null, ...more: string[]) => [...before.flatMap((one) => change(one) ?? []), ...more].sort();
  await after(["calendar_change", { event: wed, start: "2027-01-27T14:00" }], "Change “Algebra” (Wed, Jan 27 10:00–11:30): Wed, Jan 27 14:00–15:30",
    but((one) => one.replace("01-27 10:00–11:30", "01-27 14:00–15:30")));
  await after(["calendar_change", { event: wed, onwards: true, start: "2027-01-28T10:00" }], "Change “Algebra”, every time from Wed, Jan 27 on: Wed moves to Thu",
    // A day off was a Wednesday's: the Thursday of that week is not one.
    but((one) => one.replace("01-27", "01-28").replace("02-10", "02-11"), "02-04 10:00–11:30 Algebra @Room 3"));
  await after(["calendar_change", { event: wed, onwards: true, start: "2027-01-28T09:00", end: "2027-01-28T10:00", location: "Room 5" }], "Change “Algebra”, every time from Wed, Jan 27 on: Wed moves to Thu, at 09:00–10:00, place Room 5",
    but((one) => (one < "01-26" ? one : one.replace("01-27", "01-28").replace("02-10", "02-11").replace("10:00–11:30", "09:00–10:00").replace("Room 3", "Room 5")), "02-04 09:00–10:00 Algebra @Room 5"));
  const { detail } = await after(["calendar_change", { event: wed, title: "Algebra II", notes: "Bring the book", location: "" }], "Change “Algebra” (Wed, Jan 27 10:00–11:30): call it “Algebra II”, no place, a new description",
    but((one) => (one.startsWith("01-27") ? "01-27 10:00–11:30 Algebra II" : one)));
  assert.equal(detail, "Bring the book", "what is written is read before the yes");
  await after(["calendar_remove", { event: wed }], "Delete “Algebra” (Wed, Jan 27 10:00–11:30)", but((one) => (one.startsWith("01-27") ? null : one)));
  await after(["calendar_remove", { event: wed, onwards: true }], "Delete “Algebra”, every time from Wed, Jan 27 on", but((one) => (one >= "01-27" ? null : one)));
});

test("a change that could not be made is refused when it is proposed, not at the yes", async (t) => {
  const w = world(t);
  await connect(w, google().service);
  accept(w, (await propose(w, ["calendar_add", { ...algebra[1], calendar: "Zirma" }])).id);
  const event = on(w, "2027-01-27").id;
  const refused = async (tool: string, params: object) => { const text = await said(w, [tool, { event, ...params }]); assert.doesNotMatch(text, /^Proposed/); return text; };
  assert.match(await refused("calendar_change", { onwards: true, start: "2027-01-29T10:00" }), /on that day of the week already/);
  assert.match(await refused("calendar_change", { onwards: true, start: "2027-02-11T10:00" }), /moves within that week/);
  assert.match(await refused("calendar_change", { title: "Algebra", start: "2027-01-27T10:00", location: "Room 3" }), /Nothing would change/);
  assert.match(await refused("calendar_change", { event: "zirma:gone", title: "x" }), /No event/);
  const review = listEvents(w, "2027-01-27", "2027-01-27").find((one) => one.title === "Review")!.id;
  assert.match(await refused("calendar_change", { event: review, title: "x" }), /in the user's Google Calendar/);
  assert.match(await refused("calendar_remove", { event: review }), /in the user's Google Calendar/);
  assert.equal(listOutbound(w).length, 0);
});

test("two steps may be about one event; one changed by the user since it was proposed is left as they made it", async (t) => {
  const w = world(t);
  accept(w, (await propose(w, algebra)).id);
  const both = await propose(w,
    ["calendar_change", { event: on(w, "2027-01-20").id, onwards: true, start: "2027-01-21T12:00" }],
    ["calendar_remove", { event: on(w, "2027-01-25").id }],
    ["calendar_change", { event: on(w, "2027-01-29").id, location: "Room 9" }]);
  assert.equal(accept(w, both.id), "executed");
  assert.deepEqual(lines(w).slice(0, 4), ["01-21 12:00–13:30 Algebra @Room 3", "01-22 12:00–13:30 Algebra @Room 3", "01-28 12:00–13:30 Algebra @Room 3", "01-29 12:00–13:30 Algebra @Room 9"]);
  const kept = lines(w);
  const { id } = await propose(w, ["calendar_remove", { event: on(w, "2027-01-28").id }]);
  ask(w, "calendar.edit", { account: "zirma", id: on(w, "2027-01-28").id, title: "Algebra, exam" });
  assert.equal(accept(w, id), "stale");
  assert.deepEqual(lines(w), kept.map((one) => (one.startsWith("01-28") ? one.replace("Algebra", "Algebra, exam") : one)));
});

test("a time changed by the user since is left as they made it, whichever step it is in and in everything from a time on", async (t) => {
  const w = world(t);
  accept(w, (await propose(w, algebra)).id);
  const first = on(w, "2027-01-20").id, second = on(w, "2027-01-25").id;
  const change = (day: string, title: string) => ask(w, "calendar.edit", { account: "zirma", id: on(w, day).id, title });
  let n = 0;
  const late = async (...calls: Call[]) => {
    const { id } = await propose(w, ...calls);
    change("2027-01-25", `Exam ${++n}`);
    const kept = lines(w);
    assert.equal(accept(w, id), "stale");
    assert.deepEqual(lines(w), kept, "nothing of it is done");
  };
  await late(["calendar_change", { event: first, location: "Room 9" }], ["calendar_remove", { event: second }]);
  await late(["calendar_change", { event: first, location: "Room 9" }], ["calendar_move", { event: second, start: "2027-01-25T15:00", end: "2027-01-25T16:00" }]);
  await late(["calendar_remove", { event: first, onwards: true }]);
  await late(["calendar_change", { event: first, onwards: true, start: "2027-01-21T12:00" }]);
  // Cancelled since: that is a change to what follows, too.
  const { id } = await propose(w, ["calendar_change", { event: first, onwards: true, location: "Room 5" }]);
  ask(w, "calendar.delete", { account: "zirma", id: on(w, "2027-01-29").id });
  assert.equal(accept(w, id), "stale");
  // One before the time it begins at is not among them.
  const rest = await propose(w, ["calendar_remove", { event: second, onwards: true }]);
  change("2027-01-20", "First lesson");
  assert.equal(accept(w, rest.id), "executed");
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-20", "01-22"]);
});

test("a class that waits for a yes is moved by any of its times: the hour for all, the day for that day of the week", async (t) => {
  const w = world(t);
  updateSettings(w, { locale: "en" });
  const { id } = await propose(w, algebra);
  const step = () => listOpenProposals(w).find((proposal) => proposal.id === id)!;
  const move = (day: string, when: object) => ask(w, "calendar.retime", { proposal: id, step: 0, day, when });
  move("2027-01-27", at("2027-01-27", "13:00", "14:30"));
  assert.match(step().steps[0].preview, /: Wed, Jan 20 13:00–14:30 at Room 3, repeating every Mon, Wed and Fri until/);
  move("2027-01-27", at("2027-01-28", "13:00", "14:30"));
  assert.match(step().steps[0].preview, /: Thu, Jan 21 13:00–14:30 at Room 3, repeating every Mon, Thu and Fri until/);
  assert.equal(step().summary, "As you said.\n↪ You moved “Algebra” to Thu, Jan 21 13:00–14:30, every Mon, Thu and Fri");
  assert.throws(() => move("2027-01-28", at("2027-01-29", "13:00", "14:30")), { code: "exists" });
  assert.throws(() => move("2027-01-28", at("2027-02-09", "13:00", "14:30")), { code: "invalid" });
  const input = step().steps[0].input as AddInput;
  assert.deepEqual([input.repeat!.on, input.repeat!.skip!.length], [["MO", "TH", "FR"], 5], "the days left out stay left out");
  accept(w, id);
  assert.deepEqual(lines(w).map((one) => one.slice(0, 5)), ["01-21", "01-22", "01-25", "01-28", "01-29", "02-08", "02-11", "02-12"]);
});
