import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptProposal, answerOutbound, CORE_MIGRATIONS, listNotices, listOpenProposals, listOutbound, openWorld, splitAnswer, updateSettings, type World } from "@zirma/core";
import { applyStep, assistantTools, deliverQueued, invokeOp, runQuery, runTools, ServiceError, type GoogleService } from "@zirma/module-kit";
import { calendarModule, listEvents, syncCalendar, type CalendarSnapshot } from "../src/index.ts";
import type { CalendarWritten } from "../src/types.ts";
import { pendingChanges, sameTitle, type AddInput } from "../src/write.ts";
import { aiOver, type AiGoogle } from "./google-ai.ts";

const snapshotOf = (w: World) => calendarModule.snapshot!(w) as CalendarSnapshot;

const world = (): World => openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
const signal = new AbortController().signal;
const today = new Date();
const at = (dayOffset: number, hours: number, minutes = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + dayOffset, hours, minutes);
const pad = (n: number) => String(n).padStart(2, "0");
const local = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
const event = (w: World, title: string) => listEvents(w, "0000-01-01", "9999-12-31").find((candidate) => candidate.title === title)!;

interface Sent { method: string; url: string; body: unknown; headers?: Record<string, string> }
/** A Google Calendar with one meeting the user organizes (`notes`: its description) and one invitation; `answers`
 * scripts the replies to changes. */
function fakeGoogle(options: { capabilities?: string[]; answers?: Array<{ status: number; body?: Record<string, unknown> } | Error>; current?: Record<string, unknown>; notes?: string } = {}) {
  const sent: Sent[] = [];
  const answers = [...(options.answers ?? [])];
  const google: GoogleService = {
    accounts: () => [{ email: "me@example.com", capabilities: options.capabilities ?? ["calRead", "calWrite"] }],
    async session() {
      return {
        async get(url) {
          if (url.includes("/calendarList")) return { items: [{ id: "me@example.com", summary: "Me", primary: true, accessRole: "owner" }, { id: "team", summary: "Team", selected: true, accessRole: "reader" }] };
          if (url.endsWith("/events/standup")) return options.current ?? {};
          if (url.endsWith("/events/demo")) return { etag: "\"e9\"", attendees: [{ email: "vendor@x.com", organizer: true }, { email: "me@example.com", self: true, responseStatus: "needsAction" }] };
          if (url.includes("/calendars/team/")) return { items: [] };
          return { items: [
            { id: "standup", etag: "\"e1\"", summary: "Standup", ...(options.notes ? { description: options.notes } : {}), start: { dateTime: at(1, 9, 30).toISOString() }, end: { dateTime: at(1, 9, 45).toISOString() },
              organizer: { self: true, email: "me@example.com" }, attendees: [{ self: true, responseStatus: "accepted" }, { email: "a@x.com" }, { email: "b@x.com" }] },
            { id: "demo", etag: "\"e9\"", summary: "Vendor demo", start: { dateTime: at(1, 14, 30).toISOString() }, end: { dateTime: at(1, 15).toISOString() },
              organizer: { email: "vendor@x.com" }, attendees: [{ email: "vendor@x.com" }, { self: true, responseStatus: "needsAction" }] },
          ] };
        },
        async send(method, url, body, init) {
          sent.push({ method, url: url.replace("https://www.googleapis.com/calendar/v3", ""), body, ...(init?.headers ? { headers: init.headers } : {}) });
          const next = answers.shift();
          if (next instanceof Error) throw next;
          return { status: next?.status ?? 200, body: next?.body ?? { id: "created", htmlLink: "https://calendar.google.com/e" } };
        },
      };
    },
  };
  return { google, sent };
}

const proposing = (w: World, googleAi?: AiGoogle) => assistantTools(w, [calendarModule], () => (googleAi ? { googleAi } : {})).find((tool) => tool.name === "propose")!;
/** Zirma proposes `calls` the way a run does (the propose tool), and the user accepts. */
async function proposeAndAccept(w: World, googleAi: AiGoogle, calls: Array<{ tool: string; params: Record<string, unknown> }>): Promise<void> {
  const propose = proposing(w, googleAi);
  const said = splitAnswer(await propose.execute({ title: "Calendar changes?", summary: "", calls }, signal)).text;
  assert.match(said, /^Proposed/, said);
  const [proposal] = listOpenProposals(w);
  assert.equal(acceptProposal(w, proposal.id, (step) => { applyStep(w, [calendarModule], step); }).state, "executed");
}

test("a run can only propose calendar changes: the tools are not offered to call, and propose names them", () => {
  const w = world();
  assert.deepEqual(runTools(w, [calendarModule]).map((tool) => tool.name), ["calendar_list"]);
  const propose = assistantTools(w, [calendarModule]).find((tool) => tool.name === "propose")!;
  assert.match(propose.description, /calendar_add, calendar_move, calendar_change, calendar_remove, calendar_respond/);
});

test("Google asking to wait (429) puts a change off to the next pass; it is not told as refused", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 429, body: { error: { message: "Rate Limit Exceeded" } } }, { status: 200 }] });
  await syncCalendar(w, { google });
  byHand(w, "calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: "Plan", when: { start: at(2, 14).toISOString(), end: at(2, 15).toISOString() } });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual([listOutbound(w)[0].state, listOutbound(w)[0].error], ["queued", "Google answered 429"]);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.equal(listOutbound(w)[0].state, "done");
  assert.equal(sent.length, 2);
});

test("holding time: proposed in the user's words, accepted, and made through Google's server for an AI, once even when a reply was lost", async () => {
  const w = world();
  const { google, sent } = fakeGoogle();
  const googleAi = aiOver(google, { answers: [new ServiceError("unavailable", "no network")] });
  await syncCalendar(w, { google });
  updateSettings(w, { locale: "zh" });
  const start = at(2, 14), end = at(2, 16);
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Write the proposal", start: local(start), end: local(end) } }]);
  const [outbound] = listOutbound(w);
  assert.match(outbound.preview, /^在「Me」加「Write the proposal」：.* 14:00–16:00$/);
  assert.equal(outbound.state, "queued");

  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.equal(listOutbound(w)[0].state, "queued", "Google was down: tried again next pass");
  const before = googleAi.calls.length;
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.equal(listOutbound(w)[0].state, "done");
  assert.equal(googleAi.calls[before].tool, "list_events", "looked for first: the lost try may have made it");
  assert.deepEqual(googleAi.changes().at(-1), { tool: "create_event", params: {
    calendarId: "me@example.com", summary: "Write the proposal", startTime: `${local(start)}:00`, endTime: `${local(end)}:00`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, notificationLevel: "NONE",
  } });
  assert.equal(googleAi.changes().length, 2);
  assert.equal(event(w, "Write the proposal").id, "me@example.com:google1", "on the page at once, by the id Google gave it");
  assert.deepEqual(sent, [], "nothing of the AI's goes by the pages' way");
});

test("a new event whose answer was lost is never made twice, nor taken for one like it: the user is asked to look", async () => {
  const asked = { title: "Standup", start: local(at(1, 9, 30)), end: local(at(1, 9, 45)), again: true };
  const settled = async (options: Parameters<typeof aiOver>[1], google: GoogleService, params: Record<string, unknown> = asked) => {
    const w = world(), googleAi = aiOver(google, options);
    await syncCalendar(w, { google });
    await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params }]);
    for (let pass = 0; pass < 2; pass++) await deliverQueued(w, calendarModule, { google, googleAi }, signal);
    const [{ state, result, payload }] = listOutbound(w);
    return { w, googleAi, state, result, made: googleAi.changes().length, step: payload as { account: string; calendarId: string; eventId: string } };
  };
  const own = (created?: string, more: object = {}): GoogleService => {
    const { google } = fakeGoogle();
    return { ...google, session: async (account) => {
      const session = await google.session(account);
      return { ...session, get: async (url) => {
        const body = await session.get(url);
        const items = body.items as Array<{ id: string }> | undefined;
        return items ? { ...body, items: items.map((item) => (item.id === "standup" ? { ...item, ...(created ? { created } : {}), ...more } : item)) } : body;
      } };
    } };
  };
  const down = [new ServiceError("unavailable", "no network")], longAgo = "2026-01-01T00:00:00Z";

  // It never arrived, and the one of the same name there is older than the change: another one is made.
  const never = await settled({ answers: [...down] }, own(longAgo));
  assert.deepEqual([never.state, never.result, never.made], ["done", { id: "google1", link: "https://calendar.google.com/e" }, 2]);
  // The same when the older one is a time of a repeating event.
  const series = await settled({ answers: [...down] }, own(longAgo, { recurringEventId: "oldseries" }));
  assert.deepEqual([series.state, series.result], ["done", { id: "google1", link: "https://calendar.google.com/e" }]);

  // Made, but the answer never came; it is not made again, and no id is taken for its own. Nor when it repeats, nor
  // when Google does not say how old one like it is.
  const { google } = fakeGoogle();
  const lost = [
    await settled({ lost: 1 }, google, { title: "Write", start: local(at(2, 14)), end: local(at(2, 15)) }),
    await settled({ lost: 1 }, google, { title: "Class", start: local(at(2, 14)), end: local(at(2, 15)), repeat: "week" }),
    await settled({ answers: [...down] }, google),
  ];
  for (const one of lost) {
    assert.deepEqual([one.state, one.result, one.made], ["unknown", null, 1]);
    const [notice] = listNotices(one.w);
    assert.deepEqual([notice.payload.state, notice.payload.module], ["unknown", "calendar"]);
    // Nothing is known to take back: neither now, nor by an undo that was waiting behind it.
    const { account, calendarId, eventId } = one.step;
    assert.throws(() => byHand(one.w, "calendar.delete", { account, id: `${calendarId}:${eventId}` }), { name: "Refused", code: "state", message: /look in the calendar/ });
  }

  const w = world(), { google: pages, sent } = fakeGoogle(), googleAi = aiOver(pages, { lost: 1 });
  await syncCalendar(w, { google: pages });
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Write", start: local(at(2, 14)), end: local(at(2, 15)) } }]);
  const { account, calendarId, eventId } = listOutbound(w)[0].payload as { account: string; calendarId: string; eventId: string };
  byHand(w, "calendar.delete", { account, id: `${calendarId}:${eventId}` });
  for (let pass = 0; pass < 2; pass++) await deliverQueued(w, calendarModule, { google: pages, googleAi }, signal);
  assert.deepEqual([listOutbound(w).map((one) => one.state), sent], [["unknown", "failed"], []], "the undo that waited deletes nothing by guess");
});

test("a new event that never gets a clear answer ends as not known, not as failed", async () => {
  const end = async (answers: Error[], then?: (options: { revoked: boolean }) => void) => {
    const w = world(), { google } = fakeGoogle(), made = aiOver(google, { answers }), options = { revoked: false };
    const googleAi: AiGoogle = { ...made, accounts: () => made.accounts().map((one) => (options.revoked ? { ...one, capabilities: [] } : one)) };
    await syncCalendar(w, { google });
    await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Write", start: local(at(2, 14)), end: local(at(2, 15)) } }]);
    for (let pass = 0; pass < 6; pass++) {
      await deliverQueued(w, calendarModule, { google, googleAi }, signal);
      then?.(options);
    }
    return [listOutbound(w)[0].state, made.changes().length];
  };
  const timedOut = () => new ServiceError("unavailable", "timed out");
  assert.deepEqual(await end([timedOut(), timedOut(), timedOut(), timedOut(), timedOut()]), ["unknown", 5]);
  // The calendar was looked at and did not have it, so a clear no of the next try is the whole answer.
  assert.deepEqual(await end([timedOut(), new ServiceError("unavailable", "Invalid time range", 400)]), ["failed", 2]);
  assert.deepEqual(await end([new ServiceError("unavailable", "Invalid time range", 400)]), ["failed", 1]);
  // Access taken away in between: whether the first try made it can no longer be seen.
  assert.deepEqual(await end([timedOut()], (options) => { options.revoked = true; }), ["unknown", 1]);
});

test("a proposed event has an id planned from the start, by which whoever accepts the proposal takes back the one Google made", async () => {
  const w = world();
  const { google, sent } = fakeGoogle();
  const googleAi = aiOver(google);
  await syncCalendar(w, { google });
  const accepted = async (title: string, hour: number) => {
    await proposing(w, googleAi).execute({ title: "Add it?", summary: "", calls: [{ tool: "calendar_add", params: { title, start: local(at(1, hour)), end: local(at(1, hour + 1)) } }] }, signal);
    const [proposal] = listOpenProposals(w);
    const step = proposal.steps[0].input as { account: string; calendarId: string; eventId: string };
    assert.match(step.eventId, /^isocline[0-9a-v]{20}$/);
    assert.equal(acceptProposal(w, proposal.id, (one) => { applyStep(w, [calendarModule], one); }).state, "executed");
    return { account: step.account, id: `${step.calendarId}:${step.eventId}` };
  };
  const undo = (input: object, n: number) => invokeOp(w, [calendarModule], { op: "calendar.delete", requestId: `undo-000${n}-aaaaaaaa`, input }).result as { queued?: string };
  // Taken back before Google has heard of it: the delete waits behind the add, and is for the event that add made.
  const early = await accepted("Meet Alex", 15);
  assert.equal(listOutbound(w)[0].quiet, false, "one from a proposal is told when it is done");
  assert.ok(undo(early, 1).queued);
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.deepEqual([googleAi.changes().length, sent.map((one) => [one.method, one.url])], [1, [["DELETE", "/calendars/me%40example.com/events/google1?sendUpdates=none"]]]);
  // Taken back once it is there.
  const late = await accepted("Meet Kim", 17);
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.ok(event(w, "Meet Kim"));
  assert.ok(undo(late, 2).queued);
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.ok(sent[1].url.includes("/events/google2?"), sent[1].url);
  assert.equal(event(w, "Meet Kim"), undefined);
});

test("a repeating event is one event with Google's rule and the time zone; a step names the events it overlaps", async () => {
  const w = world();
  const { google } = fakeGoogle();
  const googleAi = aiOver(google), reach = { services: { googleAi } };
  await syncCalendar(w, { google });
  updateSettings(w, { locale: "zh" });
  const add = calendarModule.tools.find((tool) => tool.name === "calendar_add")!;
  // Over the standup (9:30–9:45 tomorrow).
  const over = await add.pin!(w, { title: "Team meeting", start: local(at(1, 9)), end: local(at(1, 10)) } as never, reach) as { preview: string };
  assert.match(over.preview, /（和「Standup」09:30–09:45重叠）$/);
  const free = await add.pin!(w, { title: "Team meeting", start: local(at(1, 11)), end: local(at(1, 12)) } as never, reach) as { preview: string };
  assert.doesNotMatch(free.preview, /重叠/);
  await assert.rejects(async () => add.pin!(w, { title: "x", start: local(at(1, 11)), until: "2027-01-01" } as never, reach), { name: "Refused", message: /only for an event that repeats/ });

  const last = at(30, 0);
  const until = `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`;
  const words = async (params: object) => (await add.pin!(w, { title: "Class", start: "2027-03-01T10:00", end: "2027-03-01T11:30", ...params } as never, reach) as { preview: string }).preview;
  assert.equal(await words({ on: ["MO", "WE", "FR"], until: "2027-05-08", skip: ["2027-03-15/2027-03-21", "2027-04-05"] }), "在「Me」加「Class」：3月1日周一 10:00–11:30，每周一、三、五重复到 2027-05-08，跳过 3月15日–3月21日、4月5日");
  assert.equal(await words({ every_weeks: 2, on: ["TH"] }), "在「Me」加「Class」：3月4日周四 10:00–11:30，每 2 周的周四重复，没说到哪天为止");
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Team meeting", start: local(at(2, 15)), end: local(at(2, 16)), repeat: "week", until } }]);
  assert.match(listOutbound(w)[0].preview, new RegExp(`15:00–16:00，每周重复到 ${until}$`));
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  const params = googleAi.changes()[0].params as { recurrenceData: string[]; startTime: string; timeZone: string };
  assert.match(params.recurrenceData[0], /^RRULE:FREQ=WEEKLY;UNTIL=\d{8}T\d{6}Z$/);
  assert.deepEqual([params.startTime, params.timeZone], [`${local(at(2, 15))}:00`, Intl.DateTimeFormat().resolvedOptions().timeZone]);
});

test("moving: only events the user organizes, guests told; not when the event is elsewhere by then, and done when it is there already", async () => {
  const time = (from: number, minutes = 30) => ({ start: { dateTime: at(1, from, minutes).toISOString() }, end: { dateTime: at(1, from, minutes + 15).toISOString() } });
  const moved = async (now?: Record<string, unknown>) => {
    const w = world();
    const { google, sent } = fakeGoogle();
    await syncCalendar(w, { google });
    const googleAi = aiOver(google), demo = event(w, "Vendor demo"), standup = event(w, "Standup");
    assert.deepEqual([standup.editable, standup.invited, demo.editable, demo.invited], [true, false, false, true]);
    const move = calendarModule.tools.find((tool) => tool.name === "calendar_move")!;
    await assert.rejects(async () => move.pin!(w, { event: demo.id, start: local(at(1, 16)), end: local(at(1, 17)) } as never, { services: { googleAi } }), { name: "Refused", message: /does not organize/ });
    await proposeAndAccept(w, googleAi, [{ tool: "calendar_move", params: { event: standup.id, start: local(at(1, 10)), end: local(at(1, 10, 15)) } }]);
    assert.match(listOutbound(w)[0].preview, /tells 2 other guests/);
    const then = aiOver(google, { now: now ? { standup: now } : {} });
    await deliverQueued(w, calendarModule, { google, googleAi: then }, signal);
    const [{ state, error }] = listOutbound(w);
    assert.deepEqual(sent, []);
    const at10 = state === "done" && listEvents(w, "0000-01-01", "9999-12-31").find((one) => one.title === "Standup")!.start === at(1, 10).toISOString();
    w.close();
    return { state, error, at10, changes: then.changes() };
  };
  assert.deepEqual(await moved(), { state: "done", error: null, at10: true, changes: [{ tool: "update_event", params: {
    calendarId: "me@example.com", eventId: "standup", startTime: `${local(at(1, 10))}:00`, endTime: `${local(at(1, 10, 15))}:00`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, notificationLevel: "ALL",
  } }] });
  assert.deepEqual(await moved(time(14)), { state: "failed", error: "The event changed in Google since this was proposed", at10: false, changes: [] });
  assert.deepEqual(await moved({ status: "cancelled" }), { state: "failed", error: "The event is no longer in the calendar", at10: false, changes: [] });
  assert.deepEqual(await moved(time(10, 0)), { state: "done", error: null, at10: true, changes: [] }, "an earlier try had made it: guests are not told twice");
});

test("answering an invitation: the answer goes to the organizer, once", async () => {
  const w = world();
  const { google, sent } = fakeGoogle();
  const googleAi = aiOver(google);
  await syncCalendar(w, { google });
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_respond", params: { event: event(w, "Vendor demo").id, response: "declined" } }]);
  assert.match(listOutbound(w)[0].preview, /^Decline “Vendor demo”/);
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.deepEqual(googleAi.changes(), [{ tool: "respond_to_event", params: { calendarId: "me@example.com", eventId: "demo", responseStatus: "declined", notificationLevel: "ALL" } }]);
  assert.deepEqual([listOutbound(w)[0].state, sent], ["done", []]);
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_respond", params: { event: event(w, "Vendor demo").id, response: "declined" } }]);
  const answered = aiOver(google, { now: { demo: { attendees: [{ self: true, responseStatus: "declined" }] } } });
  await deliverQueued(w, calendarModule, { google, googleAi: answered }, signal);
  assert.deepEqual([listOutbound(w)[1].state, answered.changes()], ["done", []]);
});

test("what Google asks before a change others hear of waits for the user's own answer, and only that answer goes back", async () => {
  for (const choice of ["ALLOW_ONCE", "DENY_ONCE"]) {
    const w = world();
    const { google } = fakeGoogle();
    const googleAi = aiOver(google, { asks: "Zirma wants to change **Standup** (2 guests)" }), services = { google, googleAi };
    await syncCalendar(w, { google });
    await proposeAndAccept(w, googleAi, [{ tool: "calendar_move", params: { event: event(w, "Standup").id, start: local(at(1, 10)), end: local(at(1, 10, 15)) } }]);
    await deliverQueued(w, calendarModule, services, signal);
    const [asked] = listOutbound(w), [notice] = listNotices(w).filter((one) => one.kind === "outbound");
    assert.deepEqual([asked.state, asked.attempts, asked.question?.message, notice.payload.state, notice.class], ["queued", 0, "Zirma wants to change **Standup** (2 guests)", "asking", "needs_you"]);
    assert.deepEqual(pendingChanges(w).map((change) => [change.added, change.asking]), [[false, true]], "the page says whom it waits for");
    const calls = googleAi.calls.length;
    await deliverQueued(w, calendarModule, services, signal);
    assert.equal(googleAi.calls.length, calls, "not asked about again while it waits");

    assert.throws(() => answerOutbound(w, asked.id, "ALLOW_EVERYTHING"), { name: "OutboundAnswerError", code: "invalid" });
    answerOutbound(w, asked.id, choice);
    assert.throws(() => answerOutbound(w, asked.id, choice), { name: "OutboundAnswerError", code: "gone" });
    await deliverQueued(w, calendarModule, services, signal);
    assert.equal(listOutbound(w)[0].state, choice === "ALLOW_ONCE" ? "done" : "failed");
    assert.equal(googleAi.calls.length > calls, choice === "ALLOW_ONCE", "a no is not taken to Google: nothing was changed there");
    assert.deepEqual(listNotices(w).filter((one) => one.kind === "outbound"), [], "their own no is no news");
    w.close();
  }
});

test("an event with only a start is proposed as one hour; moving one still needs both ends", async () => {
  const w = world();
  const { google } = fakeGoogle(), reach = { services: { googleAi: aiOver(google) } };
  await syncCalendar(w, { google });
  updateSettings(w, { locale: "zh" });
  const add = calendarModule.tools.find((tool) => tool.name === "calendar_add")!;
  const pinned = await add.pin!(w, { title: "Final", start: local(at(3, 16)) } as never, reach) as { preview: string; input: { when: { start: string; end: string } } };
  assert.match(pinned.preview, /16:00–17:00$/);
  assert.equal(Date.parse(pinned.input.when.end) - Date.parse(pinned.input.when.start), 60 * 60_000);
  await assert.rejects(async () => add.pin!(w, { title: "Final", end: local(at(3, 17)) } as never, reach), { name: "Refused", message: /Give start and end/ });

  const move = calendarModule.tools.find((tool) => tool.name === "calendar_move")!;
  await assert.rejects(async () => move.pin!(w, { event: event(w, "Standup").id, start: local(at(3, 16)) } as never, reach), { name: "Refused", message: /Give start and end/ });
});

test("an event made by hand can be taken back at once: the delete goes after the add, and the page shows neither", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 200, body: {} }, { status: 204 }] });
  await syncCalendar(w, { google });
  const start = at(2, 16), end = at(2, 17);
  const said = byHand(w, "calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: "Final", when: { start: start.toISOString(), end: end.toISOString() } });
  assert.ok(byHand(w, "calendar.delete", { account: "me@example.com", id: said.id }).queued, "not in the mirror yet, and still theirs to take back");
  assert.deepEqual(snapshotOf(w).pending.map((change) => [change.id, change.added, change.removed ?? false]), [[said.id, true, false], [said.id, false, true]]);
  await deliverQueued(w, calendarModule, { google }, signal);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((request) => request.method), ["POST", "DELETE"]);
  assert.equal(listEvents(w, "0000-01-01", "9999-12-31").some((candidate) => candidate.title === "Final"), false);
  assert.throws(() => byHand(w, "calendar.delete", { account: "me@example.com", id: "me@example.com:never" }), { name: "Refused", code: "missing" });
});

test("an undo waits for its own add to finish retrying while unrelated calendar changes still go through", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 503 }, { status: 200 }, { status: 409 }, { status: 204 }] });
  await syncCalendar(w, { google });
  const account = "me@example.com";
  const input = { account, calendarId: account, title: "Focus", when: { start: at(2, 16).toISOString(), end: at(2, 17).toISOString() } };
  const made = byHand(w, "calendar.create", input);
  const undo = byHand(w, "calendar.delete", { account, id: made.id });
  byHand(w, "calendar.create", { ...input, title: "Lunch" });

  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((request) => [request.method, (request.body as { summary: string }).summary]), [["POST", "Focus"], ["POST", "Lunch"]]);
  const waiting = listOutbound(w).find((entry) => entry.id === undo.queued)!;
  assert.deepEqual([waiting.state, waiting.attempts], ["queued", 0]);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((request) => request.method), ["POST", "POST", "POST", "DELETE"]);
  assert.ok(sent.at(-1)!.url.includes(made.id.slice(account.length + 1)));
  assert.ok(listOutbound(w).every((entry) => entry.state === "done"));
});

test("upgrading an outstanding add repeats an undo that was delivered prematurely", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 503 }, { status: 404 }, { status: 200 }, { status: 204 }] });
  await syncCalendar(w, { google });
  const account = "me@example.com";
  const made = byHand(w, "calendar.create", { account, calendarId: account, title: "Focus", when: { start: at(2, 16).toISOString(), end: at(2, 17).toISOString() } });
  byHand(w, "calendar.delete", { account, id: made.id });
  w.db.prepare("UPDATE core_outbound SET after_id = NULL").run();
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(listOutbound(w).map((entry) => entry.state), ["queued", "done"]);

  w.db.exec(calendarModule.migrations.find(({ id }) => id === "calendar:6")!.sql);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((request) => request.method), ["POST", "DELETE", "POST", "DELETE"]);
  assert.ok(listOutbound(w).every((entry) => entry.state === "done"));
});

test("a proposed event is the user's to move before they say yes: the step takes the new time, and accepting adds it there", async () => {
  const w = world();
  const { google } = fakeGoogle(), googleAi = aiOver(google);
  await syncCalendar(w, { google });
  updateSettings(w, { locale: "zh" });
  await proposing(w, googleAi).execute({ title: "Add the exam to the calendar?", summary: "Exam on December 2 at 16:00.", calls: [{ tool: "calendar_add", params: { title: "Final", start: local(at(3, 16)), end: local(at(3, 17)) } }] }, signal);
  const [proposal] = listOpenProposals(w);
  const when = { start: at(4, 9).toISOString(), end: at(4, 10, 30).toISOString() };

  assert.deepEqual(byHand(w, "calendar.retime", { proposal: proposal.id, step: 0, when }), { ok: true });
  assert.deepEqual(byHand(w, "calendar.retime", { proposal: proposal.id, step: 0, when }), { ok: true }, "moved twice: one note, not two");
  const [moved] = listOpenProposals(w);
  assert.equal(moved.id, proposal.id, "still the same proposal, still waiting");
  assert.deepEqual((moved.steps[0].input as { when: unknown }).when, when);
  assert.match(moved.steps[0].preview, /^在「Me」加「Final」：.* 09:00–10:30$/);
  assert.match(moved.summary, /^Exam on December 2 at 16:00\.\n↪ 你把「Final」改到了 .* 09:00–10:30$/);
  assert.equal(moved.stale, false, "their own change does not make it stale");

  assert.throws(() => byHand(w, "calendar.retime", { proposal: proposal.id, step: 0, when: { start: when.end, end: when.start } }), { name: "Refused", code: "invalid" });
  assert.throws(() => byHand(w, "calendar.retime", { proposal: proposal.id, step: 3, when }), { name: "Refused", code: "missing" });
  assert.throws(() => byHand(w, "calendar.retime", { proposal: "nope", step: 0, when }), { name: "Refused", code: "missing" });

  const apply = (step: typeof moved.steps[number]) => { applyStep(w, [calendarModule], step); };
  assert.throws(() => acceptProposal(w, proposal.id, apply, { expectedUpdatedAt: proposal.updatedAt }), { name: "ProposalConflictError" });
  assert.equal(listOutbound(w).length, 0);
  assert.equal(acceptProposal(w, moved.id, apply, { expectedUpdatedAt: moved.updatedAt }).state, "executed");
  await deliverQueued(w, calendarModule, { google, googleAi }, signal);
  assert.equal(googleAi.changes()[0].params.startTime, `${local(at(4, 9))}:00`);
  assert.throws(() => byHand(w, "calendar.retime", { proposal: proposal.id, step: 0, when }), { name: "Refused", code: "missing" }, "decided: nothing left to move");
});

test("without the user's permission to change the calendar: nothing is proposed for it, and nothing is sent", async () => {
  const w = world();
  const readOnly = fakeGoogle({ capabilities: ["calRead"] });
  await syncCalendar(w, { google: readOnly.google });
  const add = calendarModule.tools.find((tool) => tool.name === "calendar_add")!;
  const goesTo = async (googleAi: AiGoogle) => (await add.pin!(w, { title: "Focus", start: local(at(1, 9)), end: local(at(1, 10)) } as never, { services: { googleAi } }) as { input: AddInput }).input.account;
  assert.equal(await goesTo(aiOver(readOnly.google)), "zirma", "it goes to Zirma's own calendar instead");
  const { google } = fakeGoogle(), googleAi = aiOver(google);
  await syncCalendar(w, { google });
  assert.equal(await goesTo(googleAi), "me@example.com");
  assert.equal(await goesTo(aiOver(google, { capabilities: ["calRead"] })), "zirma", "nor where the page may change it and Zirma's AI may not");

  // Allowed when proposed, taken away before delivery: refused, nothing sent.
  const shutOut = aiOver(google, { capabilities: [] });
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Focus", start: local(at(1, 9)), end: local(at(1, 10)) } }]);
  await deliverQueued(w, calendarModule, { google, googleAi: shutOut }, signal);
  assert.deepEqual(shutOut.calls, []);
  assert.equal(listOutbound(w)[0].state, "failed");

  // Google stops honouring the account mid-delivery: failed, and says to reconnect.
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Focus 2", start: local(at(1, 11)), end: local(at(1, 12)) } }]);
  await deliverQueued(w, calendarModule, { google, googleAi: aiOver(google, { down: new ServiceError("reconnect", "Google refused the access") }) }, signal);
  // Google's tool itself says no: told in its words, not tried again.
  await proposeAndAccept(w, googleAi, [{ tool: "calendar_add", params: { title: "Focus 3", start: local(at(1, 12)), end: local(at(1, 13)) } }]);
  await deliverQueued(w, calendarModule, { google, googleAi: aiOver(google, { answers: [new ServiceError("unavailable", "Invalid time range", 400)] }) }, signal);
  assert.deepEqual(listOutbound(w).map((outbound) => [outbound.state, outbound.error?.slice(0, 33)]),
    [["failed", "Zirma may not change this calenda"], ["failed", "Google refused the access"], ["failed", "Google refused: Invalid time range"]].map(([state, error]) => [state, error.slice(0, 33)]));
});

let request = 0;
/** What the calendar page sends when the user saves. */
const byHand = (w: World, op: string, input: unknown) => invokeOp(w, [calendarModule], { op, requestId: `hand-${++request}`, input }).result as CalendarWritten;

test("by hand: an event typed into the page goes out with no proposal, shows as on its way, and is in the mirror the moment Google answers", async () => {
  const w = world();
  const start = at(2, 14), end = at(2, 15);
  const created = { id: "", summary: "Lunch with Mia", location: "Cafe", description: "Bring the draft", etag: "\"n1\"", start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() }, htmlLink: "https://calendar.google.com/e" };
  const { google, sent } = fakeGoogle({ answers: [{ status: 200, body: created }] });
  await syncCalendar(w, { google });

  const said = byHand(w, "calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: " Lunch with Mia ", when: { start: start.toISOString(), end: end.toISOString() }, location: "Cafe", notes: "Bring the draft" });
  assert.match(said.id, /^me@example\.com:isocline[0-9a-v]{20}$/);
  assert.deepEqual([said.changed, listOutbound(w)[0].id, listOutbound(w)[0].quiet], [true, said.queued, true]);
  assert.deepEqual(listOpenProposals(w), [], "saving was the yes");
  const [pending] = snapshotOf(w).pending;
  assert.deepEqual(pending, { id: said.id, account: "me@example.com", calendarId: "me@example.com", added: true, title: "Lunch with Mia", when: { start: start.toISOString(), end: end.toISOString() }, location: "Cafe", k: said.k });

  created.id = said.id.slice("me@example.com:".length);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent[0].body, { id: created.id, summary: "Lunch with Mia", start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() }, location: "Cafe", description: "Bring the draft" });
  const snapshot = snapshotOf(w);
  assert.deepEqual(snapshot.pending, []);
  const lunch = snapshot.events.find((candidate) => candidate.id === said.id)!;
  assert.deepEqual([lunch.title, lunch.location, lunch.editable, lunch.k], ["Lunch with Mia", "Cafe", true, said.k], "no read of Google was needed to show it, and it kept the colour it was drawn in");
  assert.notEqual(said.k, event(w, "Standup").k, "a new series: its own colour, the one least used");
  assert.deepEqual(runQuery([calendarModule], w, "calendar.event", { account: "me@example.com", id: said.id }), { notes: "Bring the draft" });
  assert.deepEqual(listNotices(w).filter((notice) => notice.kind === "outbound"), [], "they watched it happen: no notice");
});

test("by hand: changing an event sets only what was changed, tells its guests, and can turn it into whole days", async () => {
  const w = world();
  const { google, sent } = fakeGoogle();
  await syncCalendar(w, { google });
  const standup = event(w, "Standup");
  const day = `${at(3, 0).getFullYear()}-${pad(at(3, 0).getMonth() + 1)}-${pad(at(3, 0).getDate())}`;

  assert.deepEqual(byHand(w, "calendar.edit", { account: standup.account, id: standup.id, title: "Standup" }), { id: standup.id, changed: false });
  assert.deepEqual(listOutbound(w), []);
  const renamed = byHand(w, "calendar.edit", { account: standup.account, id: standup.id, title: "Daily sync", location: "", when: { date: day, endDate: day } });
  const [outbound] = listOutbound(w);
  assert.deepEqual([outbound.action, outbound.quiet], ["edit", true]);
  assert.deepEqual(renamed, { id: standup.id, changed: true, queued: outbound.id, k: renamed.k });
  assert.match(outbound.preview, /^Change “Standup” → “Daily sync”: .* \(tells 2 other guests\)$/);
  assert.deepEqual(snapshotOf(w).pending, [{ id: standup.id, account: standup.account, calendarId: standup.calendarId, added: false, title: "Daily sync", when: { date: day, endDate: day }, location: "", k: renamed.k }]);

  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].headers], ["PATCH", "/calendars/me%40example.com/events/standup?sendUpdates=all", { "If-Match": '"e1"' }]);
  const next = `${at(4, 0).getFullYear()}-${pad(at(4, 0).getMonth() + 1)}-${pad(at(4, 0).getDate())}`;
  assert.deepEqual(sent[0].body, { summary: "Daily sync", location: "", start: { date: day, dateTime: null, timeZone: null }, end: { date: next, dateTime: null, timeZone: null } });
  assert.equal(listOutbound(w)[0].state, "done");
});

/** Notes well past 4,000 characters, whose last line is what a cut would lose. */
const LONG = `${"A line of the agenda.\n".repeat(300)}The last line.`;
const notesOf = (w: World, { account, id }: { account: string; id: string }) => (runQuery([calendarModule], w, "calendar.event", { account, id }) as { notes: string }).notes;

test("by hand: long notes are read whole, and a change to them loses nothing after the 4,000th character", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ notes: LONG });
  await syncCalendar(w, { google });
  const standup = event(w, "Standup");
  // What the page sends when the user corrects a word of what it was given.
  byHand(w, "calendar.edit", { account: standup.account, id: standup.id, notes: notesOf(w, standup).replace("A line", "1 line") });
  await deliverQueued(w, calendarModule, { google }, signal);
  const { description } = sent[0].body as { description: string };
  assert.deepEqual([description.length, description.slice(-14)], [LONG.length, "The last line."]);

  // And one that makes them longer still.
  byHand(w, "calendar.edit", { account: standup.account, id: standup.id, notes: `Read this first.\n${LONG}` });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.equal((sent[1].body as { description: string }).description, `Read this first.\n${LONG}`);
  w.close();
});

test("by hand: another title for an event with long notes says nothing of its notes to Google", async () => {
  const w = world();
  // Longer than the notes may be typed, too.
  const { google, sent } = fakeGoogle({ notes: LONG.repeat(2) });
  await syncCalendar(w, { google });
  const { account, id, title } = event(w, "Standup");
  byHand(w, "calendar.edit", { account, id, title: "Daily sync", were: { title, location: "", notes: notesOf(w, { account, id }) } });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((one) => one.body), [{ summary: "Daily sync" }]);
  w.close();
});

test("notes someone else changed after the 4,000th character are not written over", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ notes: LONG, answers: [{ status: 412 }], current: { summary: "Standup", description: `${LONG} And one more.`, etag: '"e2"' } });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  byHand(w, "calendar.edit", { account, id, notes: LONG.replace("A line", "1 line") });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual([sent.length, listOutbound(w)[0].state], [1, "failed"]);
  w.close();
});

test("notes an earlier version kept cut are never written back; the rest of the event can be changed, and the next read has them whole", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ notes: LONG, current: { summary: "Standup", description: LONG, etag: '"e1"' } });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  w.db.prepare("UPDATE calendar_events SET notes = ? WHERE id = ?").run(LONG.slice(0, 4000), id);
  w.db.exec(calendarModule.migrations.find((migration) => migration.id === "calendar:8")!.sql);

  byHand(w, "calendar.edit", { account, id, notes: notesOf(w, { account, id }).replace("A line", "1 line") });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual([sent, listOutbound(w).map((entry) => entry.state)], [[], ["failed"]]);
  byHand(w, "calendar.edit", { account, id, title: "Daily sync" });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((one) => [one.body, one.headers]), [[{ summary: "Daily sync" }, { "If-Match": '"e1"' }]]);

  await syncCalendar(w, { google });
  assert.equal(notesOf(w, { account, id }), LONG);
  assert.equal(event(w, "Standup").etag, '"e1"');
  w.close();
});

test("by hand: only what the user may change, and a refusal by Google is told", async () => {
  const w = world();
  const { google } = fakeGoogle({ answers: [{ status: 403, body: { error: { message: "Forbidden" } } }] });
  await syncCalendar(w, { google });
  const when = { start: at(1, 9).toISOString(), end: at(1, 10).toISOString() };
  assert.throws(() => byHand(w, "calendar.create", { account: "me@example.com", calendarId: "team", title: "Focus", when }), { name: "Refused", code: "no_permission" }, "a calendar they only read");
  assert.throws(() => byHand(w, "calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: "Focus", when: { start: when.end, end: when.start } }), { name: "Refused", code: "invalid" });
  const demo = event(w, "Vendor demo");
  assert.throws(() => byHand(w, "calendar.edit", { account: demo.account, id: demo.id, title: "Mine now" }), { name: "Refused", code: "no_permission" });
  assert.throws(() => byHand(w, "calendar.edit", { account: demo.account, id: "me@example.com:nope", title: "x" }), { name: "Refused", code: "missing" });
  assert.deepEqual(listOutbound(w), []);

  byHand(w, "calendar.edit", { account: "me@example.com", id: event(w, "Standup").id, notes: "Agenda: demo" });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(listNotices(w).filter((notice) => notice.kind === "outbound").map((notice) => [notice.payload.state, notice.payload.error]), [["failed", "Google refused (403) Forbidden"]]);
  assert.equal(event(w, "Standup").title, "Standup", "the mirror is as Google has it");
});

test("by hand: deleting an event the user organizes takes it out at once, tells its guests, and one already gone counts as done", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 503 }, { status: 410 }] });
  await syncCalendar(w, { google });
  const standup = event(w, "Standup"), demo = event(w, "Vendor demo");
  assert.throws(() => byHand(w, "calendar.delete", { account: demo.account, id: demo.id }), { name: "Refused", code: "no_permission" });
  assert.equal(runTools(w, [calendarModule]).concat(assistantTools(w, [calendarModule])).some((tool) => /delete/.test(tool.name)), false, "a run cannot delete, even by proposing");

  byHand(w, "calendar.delete", { account: standup.account, id: standup.id });
  const [outbound] = listOutbound(w);
  assert.deepEqual([outbound.action, outbound.quiet, outbound.idempotent], ["delete", true, true]);
  assert.match(outbound.preview, /^Delete “Standup” \(.*\) \(tells 2 other guests\)$/);
  assert.deepEqual(snapshotOf(w).pending, [{ id: standup.id, account: standup.account, calendarId: standup.calendarId, added: false, removed: true }]);

  await deliverQueued(w, calendarModule, { google }, signal);
  assert.equal(listOutbound(w)[0].state, "queued", "Google was down: tried again");
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual([sent[1].method, sent[1].url, sent[1].body], ["DELETE", "/calendars/me%40example.com/events/standup?sendUpdates=all", undefined]);
  assert.equal(listOutbound(w)[0].state, "done", "410: the first try had deleted it");
  assert.equal(snapshotOf(w).events.some((candidate) => candidate.id === standup.id), false, "out of the mirror without a read");
  assert.deepEqual(listNotices(w).filter((notice) => notice.kind === "outbound"), []);
});

test("an event already in the calendar at that minute is not proposed again, unless the run says it is another one", async () => {
  const w = world();
  const { google } = fakeGoogle();
  await syncCalendar(w, { google });
  const propose = proposing(w, aiOver(google));
  const ask = async (params: Record<string, unknown>) => splitAnswer(await propose.execute({ title: "Add?", summary: "", calls: [{ tool: "calendar_add", params }] }, signal)).text;
  const twin = await ask({ title: "Daily standup", start: local(at(1, 9, 30)) });
  assert.match(twin, /already has “Standup”.*again: true/);
  assert.equal(listOpenProposals(w).length, 0);
  // Another meeting at the same minute, or an overlap at another minute, is only named, not refused.
  assert.match(await ask({ title: "Coffee", start: local(at(1, 9, 30)) }), /^Proposed/);
  assert.match(await ask({ title: "Another standup", start: local(at(1, 9, 30)), again: true }), /^Proposed/);
  assert.equal(listOpenProposals(w).length, 2);
});

test("two titles are the same event when they share a name, not just the kind of thing", () => {
  assert.ok(sameTitle("和张伟开会", "和张伟同步"));
  assert.ok(sameTitle("Daily standup", "Standup"));
  assert.ok(sameTitle("牙医。", "牙医"));
  assert.ok(!sameTitle("和导师开会", "Team meeting"));
  assert.ok(!sameTitle("和张伟开会", "和张三吃饭"));
  assert.ok(!sameTitle("Lunch with Sarah", "Lunch with Tom"));
});

test("a retried edit cannot overtake a later rename or delete, and other events still go out", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 503 }], current: { summary: "Standup", etag: '"e1"' } });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  for (const title of ["First", "Second"]) assert.ok(byHand(w, "calendar.edit", { account, id, title }).queued);
  assert.ok(byHand(w, "calendar.delete", { account, id }).queued);
  assert.ok(byHand(w, "calendar.create", { account, calendarId: account, title: "Lunch", when: { start: at(2, 12).toISOString(), end: at(2, 13).toISOString() } }).queued);

  const changes = () => sent.map((request) => (request.body as { summary?: string } | undefined)?.summary ?? request.method);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(changes(), ["First", "Lunch"]);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(changes(), ["First", "Lunch", "First", "Second", "DELETE"]);
  assert.ok(listOutbound(w).every((entry) => entry.state === "done"));
  w.close();
});

test("renaming back to the mirror title while the first edit is pending is still a change", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 403 }] });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  assert.ok(byHand(w, "calendar.edit", { account, id, title: "Meeting" }).queued);
  assert.ok(byHand(w, "calendar.edit", { account, id, title: "Standup" }).queued);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((item) => (item.body as { summary: string }).summary), ["Meeting", "Standup"]);
  assert.deepEqual(listOutbound(w).map((entry) => entry.state), ["failed", "done"]);
  w.close();
});

test("calendar_respond refuses an invitation on a read-only calendar even when the account can write", async () => {
  const w = world();
  const { google } = fakeGoogle();
  await syncCalendar(w, { google });
  w.db.prepare(`INSERT INTO calendar_events (account, id, calendar_id, calendar, title, all_day, start_date, end_date, start_at, end_at, organizer_self, attendees, response)
    VALUES ('me@example.com', 'team:readonly-invite', 'team', 'Team', 'Shared review', 0, '2026-12-22', '2026-12-22', ?, ?, 0, 2, 'needsAction')`).run(at(1, 16).getTime(), at(1, 17).getTime());
  const respond = calendarModule.tools.find((tool) => tool.name === "calendar_respond")!;
  const invite = { id: "readonly-invite", summary: "Shared review", start: { dateTime: at(1, 16).toISOString() }, end: { dateTime: at(1, 17).toISOString() }, organizer: { email: "a@x.com" }, attendees: [{ self: true, responseStatus: "needsAction" }] };
  const team: GoogleService = { accounts: google.accounts, session: async () => ({ get: async () => ({ items: [invite] }), send: async () => { throw new Error("no writes in this test"); } }) };
  const answer = (googleAi?: AiGoogle) => (async () => respond.pin!(w, { event: "team:readonly-invite", response: "accepted" } as never, { services: googleAi ? { googleAi } : {} }));
  await assert.rejects(answer(aiOver(team)), { name: "Refused", code: "no_permission", message: /has not let you change this calendar/ });
  await assert.rejects(answer(aiOver(team, { capabilities: [] })), { name: "Refused", code: "missing" }, "an account the AI is not let in to is not asked");
  await assert.rejects(answer(aiOver(team, { down: new ServiceError("unavailable", "no network") })), { name: "Refused", code: "state", message: /could not be read/ });
  w.close();
});

test("by hand, a refusal is a shared reason with what the page needs to say it in its words, and is not recorded (refusals.md R2)", async () => {
  const w = world();
  await syncCalendar(w, { google: fakeGoogle().google });
  const demo = event(w, "Vendor demo");
  const when = { start: at(2, 14).toISOString(), end: at(2, 15).toISOString() };
  const said = (op: string, input: unknown) => {
    try { byHand(w, op, input); } catch (error) { return { name: (error as Error).name, code: (error as { code?: string }).code, detail: (error as { detail?: unknown }).detail }; }
    return assert.fail(`${op} was not refused`);
  };
  assert.deepEqual(said("calendar.edit", { account: demo.account, id: demo.id, title: "Mine now" }), { name: "Refused", code: "no_permission", detail: { organizer: false } });
  assert.deepEqual(said("calendar.create", { account: "me@example.com", calendarId: "team", title: "Focus", when }), { name: "Refused", code: "no_permission", detail: undefined });
  assert.deepEqual(said("calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: "   ", when }), { name: "Refused", code: "invalid", detail: { field: "title" } });
  assert.deepEqual(said("calendar.create", { account: "me@example.com", calendarId: "me@example.com", title: "Focus", when: { start: when.end, end: when.start } }), { name: "Refused", code: "invalid", detail: { field: "when" } });
  assert.deepEqual(said("calendar.delete", { account: demo.account, id: "me@example.com:never" }), { name: "Refused", code: "missing", detail: undefined });
  assert.throws(() => runQuery([calendarModule], w, "calendar.event", { account: demo.account, id: "me@example.com:never" }), { name: "Refused", code: "missing" });
  assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM core_commands").get()!.n, 0, "none recorded");
  assert.equal(listOutbound(w).length, 0, "nothing queued");
});

test("by hand: a new event that repeats goes to Google with its rule, from the first time it has", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 200 }] });
  await syncCalendar(w, { google });
  const { account, id: calendarId } = snapshotOf(w).sources.flatMap((source) => source.calendars.filter((calendar) => calendar.writable).map((calendar) => ({ account: source.account, id: calendar.id })))[0];
  // 2027-01-19 is a Tuesday.
  const when = (day: string) => ({ start: new Date(`${day}T10:00`).toISOString(), end: new Date(`${day}T11:00`).toISOString() });
  byHand(w, "calendar.create", { account, calendarId, title: "Algebra", when: when("2027-01-19"), repeat: { every: "week", on: ["MO", "WE"], interval: 2 } });
  await deliverQueued(w, calendarModule, { google }, signal);
  const body = sent[0].body as { recurrence: string[]; start: { dateTime: string } };
  assert.deepEqual([body.recurrence, body.start.dateTime], [["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"], when("2027-01-20").start]);
  assert.throws(() => byHand(w, "calendar.create", { account, calendarId, title: "Never", when: when("2027-01-19"), repeat: { every: "week", on: ["MO"], until: "2027-01-20" } }), { code: "invalid" });
  w.close();
});

test("a lost edit reply never overwrites a later rename or tells guests twice", async () => {
  for (const [summary, state] of [["Third", "failed"], ["Second", "done"]]) {
    const w = world();
    const { google, sent } = fakeGoogle({ answers: [new Error("lost reply")], current: { summary, etag: '"e3"' } });
    await syncCalendar(w, { google });
    const { account, id } = event(w, "Standup");
    byHand(w, "calendar.edit", { account, id, title: "Second" });
    await deliverQueued(w, calendarModule, { google }, signal);
    assert.equal(listOutbound(w)[0].state, "queued");
    await deliverQueued(w, calendarModule, { google }, signal);
    assert.deepEqual([sent.length, listOutbound(w)[0].state], [1, state]);
    w.close();
  }
});

test("another device changed only the location, so apply the rename against the fresh version", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 412 }], current: { summary: "Standup", location: "Park", etag: '"e2"' } });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  byHand(w, "calendar.edit", { account, id, title: "New" });
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.deepEqual(sent.map((request) => request.headers?.["If-Match"]), ['"e1"', '"e2"']);
  assert.deepEqual(sent[1].body, { summary: "New" });
  assert.equal(listOutbound(w)[0].state, "done");
  w.close();
});

test("a queued rename builds on the previous local edit and never writes without a version", async () => {
  for (const etag of ['"e2"', undefined]) {
    const w = world();
    const { google, sent } = fakeGoogle({ answers: [{ status: 200 }, { status: 412 }], current: { summary: "First", etag } });
    await syncCalendar(w, { google });
    const { account, id } = event(w, "Standup");
    for (const title of ["First", "Second"]) byHand(w, "calendar.edit", { account, id, title });
    await deliverQueued(w, calendarModule, { google }, signal);
    assert.deepEqual(listOutbound(w).map((item) => item.state), ["done", etag ? "done" : "failed"]);
    assert.equal(sent.length, etag ? 3 : 2);
    w.close();
  }
});

test("an editor opened before the mirror changed cannot silently take the newer version", async () => {
  const w = world();
  const { google } = fakeGoogle();
  await syncCalendar(w, { google });
  const { account, id, etag } = event(w, "Standup");
  assert.equal(etag, '"e1"');
  w.db.prepare("UPDATE calendar_events SET title = ?, etag = ? WHERE id = ?").run("Changed elsewhere", '"e2"', id);
  assert.throws(() => byHand(w, "calendar.edit", { account, id, expectedEtag: etag, title: "My title" }), { code: "changed" });
  assert.deepEqual(listOutbound(w), []);
  w.close();
});

test("a change to any field of a multi-field edit blocks the whole retry", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [new Error("lost reply")],
    current: { summary: "New", description: "Changed elsewhere", etag: '"e3"' } });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  byHand(w, "calendar.edit", { account, id, title: "New", notes: "My notes" });
  await deliverQueued(w, calendarModule, { google }, signal);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.equal(sent.length, 1);
  assert.equal(listOutbound(w)[0].state, "failed");
  w.close();
});

test("an edit is refused only over what someone else changed of the same field, and says what that is now", async () => {
  const w = world();
  const { google, sent } = fakeGoogle({ answers: [{ status: 200, body: { id: "standup", etag: '"e2"', summary: "First", organizer: { self: true },
    start: { dateTime: at(1, 9, 30).toISOString() }, end: { dateTime: at(1, 9, 45).toISOString() } } }] });
  await syncCalendar(w, { google });
  const { account, id } = event(w, "Standup");
  const when = (hour: number) => ({ start: at(1, hour).toISOString(), end: at(1, hour, 15).toISOString() });

  // The user's own save goes out while the event is open again: its version is another, its title as they saw it.
  assert.ok(byHand(w, "calendar.edit", { account, id, title: "First", were: { title: "Standup" } }).queued);
  assert.ok(byHand(w, "calendar.edit", { account, id, location: "Room 2", notes: "Bring slides", were: { location: "", notes: "" } }).queued, "still on its way");
  assert.equal((runQuery([calendarModule], w, "calendar.event", { account, id }) as { notes: string }).notes, "Bring slides", "notes on their way are what the event says");
  assert.ok(byHand(w, "calendar.edit", { account, id, notes: "Bring two", were: { notes: "Bring slides" } }).queued);
  await deliverQueued(w, calendarModule, { google }, signal);
  assert.equal(event(w, "First").etag, '"e2"');
  assert.ok(byHand(w, "calendar.edit", { account, id, title: "Second", were: { title: "First" } }).queued);
  assert.equal(sent.length, 3);

  // A guest answered, or someone moved it: nothing of what is typed. The same field changed: said, with what it is.
  w.db.prepare("UPDATE calendar_events SET etag = ?, location = 'Room 2', start_at = ?, end_at = ? WHERE id = ?").run('"e7"', Date.parse(when(11).start), Date.parse(when(11).end), id);
  assert.ok(byHand(w, "calendar.edit", { account, id, location: "Room 3", were: { location: "Room 2" } }).queued);
  const before = listOutbound(w).length;
  const mine = { account, id, title: "Mine", when: when(14) };
  try {
    byHand(w, "calendar.edit", { ...mine, were: { title: "Second", when: { start: at(1, 9, 30).toISOString(), end: at(1, 9, 45).toISOString() } } });
    assert.fail("written over a time someone else set");
  } catch (error) {
    assert.deepEqual([(error as { code?: string }).code, (error as { detail?: unknown }).detail], ["changed", { now: { when: when(11) } }]);
  }
  assert.equal(listOutbound(w).length, before);
  // Moved there by both: no clash.
  assert.ok(byHand(w, "calendar.edit", { account, id, when: when(11), were: { when: when(10) } }).queued);
  // Told so, the user keeps theirs.
  assert.ok(byHand(w, "calendar.edit", { ...mine, were: { title: "Second", when: when(11) } }).queued);
  w.close();
});

test("an edit Google was too busy for goes out on the next try, whatever its words look like at Google", async () => {
  const long = "Agenda. ".repeat(700);
  for (const [current, mirrored] of [[{}, "(no title)"], [{ summary: "  Standup " }, "Standup"], [{ summary: "Standup", description: long }, "Standup"], [{ summary: "Standup", location: " Room 1 " }, "Standup"]] as const) {
    const w = world();
    const { google, sent } = fakeGoogle({ answers: [{ status: 503 }, { status: 200 }], current: { ...current, etag: '"e1"' } });
    await syncCalendar(w, { google });
    const { account, id } = event(w, "Standup");
    const { summary = null, description = null, location = null } = current as { summary?: string; description?: string; location?: string };
    w.db.prepare("UPDATE calendar_events SET title = ?, notes = ?, location = ? WHERE id = ?").run(summary === null ? "(no title)" : summary.trim(), description, location?.trim() ?? null, id);
    assert.equal(snapshotOf(w).events.find((one) => one.id === id)!.title, mirrored);
    byHand(w, "calendar.edit", { account, id, title: "New", notes: "Mine", location: "Room 9" });
    await deliverQueued(w, calendarModule, { google }, signal);
    await deliverQueued(w, calendarModule, { google }, signal);
    assert.deepEqual([sent.length, listOutbound(w)[0].state], [2, "done"], JSON.stringify(current).slice(0, 60));
    w.close();
  }
});

test("an event Google answers nothing about is not read as one without words: an edit or a move waits, neither made nor refused", async () => {
  for (const kind of ["edit", "move"]) {
    const w = world();
    const { google, sent } = fakeGoogle({ notes: "Old notes", answers: [{ status: 503 }], current: {} });
    await syncCalendar(w, { google });
    const { account, id } = event(w, "Standup"), nothing = aiOver(google, { now: { standup: { id: undefined } } });
    if (kind === "edit") byHand(w, "calendar.edit", { account, id, notes: "" });
    else await proposeAndAccept(w, aiOver(google), [{ tool: "calendar_move", params: { event: id, start: local(at(1, 10)), end: local(at(1, 10, 15)) } }]);
    await deliverQueued(w, calendarModule, { google, googleAi: nothing }, signal);
    await deliverQueued(w, calendarModule, { google, googleAi: nothing }, signal);
    assert.deepEqual([sent.length + nothing.changes().length, listOutbound(w)[0].state], [kind === "edit" ? 1 : 0, "queued"], kind);
    w.close();
  }
});
