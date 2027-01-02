/** Changing the user's Google Calendar: adding an event (holding time), moving one they organize, answering an
 * invitation. A run never does these itself (level `external`): it proposes them, and on the user's yes each becomes
 * an outbound change (core/outbound.ts), which the home node hands to `deliverCalendar` one at a time. All of them
 * are safe to deliver again: a new event carries its own id, and a move or an answer that Google already shows counts
 * as done.
 *
 * The user needs no proposal for their own hand: on the calendar page they add an event (`calendar.create`), change
 * one they organize (`calendar.edit`) or delete it (`calendar.delete`), and saving, or confirming the delete, is the
 * yes. Those go out the same way, quietly: the page shows them on their way (`pendingChanges`), and only one that
 * fails is told. A run can propose those two for Zirma's own events only (`calendar_change`, `calendar_remove`).
 *
 * And a proposal that waits is theirs to adjust: an event Zirma proposed, drawn on the page where it would land, can
 * be dragged to another time before they say yes (`calendar.retime`). The proposal stays a proposal.
 *
 * The operations check a change against the mirror and put it together; who then takes it is the account's
 * `CalendarWriter`. Google's puts it in the outbound queue; Zirma's own calendar (own.ts) has it at once.
 */
import { acceptingProposal, askedWith, AI_SWITCH, aiMay, amendProposal, asksUser, deliveryState, enqueueOutbound, getProposal, leftOut, listOutbound, localDate, localeOf, localTime, localeTag, mayTell, ProposalStateError, Refused, userLocale, type Locale, type Outbound, type Proposal, type World, defineOp, defineQuery, defineTool, Type, type Delivered, type GoogleSession, type ModuleServices, ServiceError, type ToolReach } from "@zirma/module-kit";
import { liveEvent, seenAround, type Seen } from "./ai.ts";
import { eventsBetween } from "./events.ts";
import { addDays, mapEvent, newEventId, readCalendar, wordsOf, type GoogleEvent } from "./google.ts";
import { recurrence } from "./ics.ts";
import { colourOf, colourSeries, everySource, mirrorWindow, putEvent, type MirrorRow } from "./mirror.ts";
import { dayRefusal, here, ownOnwards, ownRefs, ownRow, ownVersion, ownWriter, undoOwn } from "./own.ts";
import { beginning, carried, dayOf, daysFrom, isOn, plusDays, ruleOf, sameWhen, timesOf, wallsIn, WEEKDAYS, type Repeat } from "./repeat.ts";
import { GOOGLE_NOTES_MAX, NOTES_MAX, OWN, type CalendarEvent, type CalendarFields, type CalendarPending, type CalendarWhen, type CalendarWritten } from "./types.ts";
import { format, SAY } from "./words.ts";

const API = "https://www.googleapis.com/calendar/v3";
const RESPONSES = ["accepted", "declined", "tentative"] as const;
type Response = (typeof RESPONSES)[number];

type When = CalendarWhen;
/** `eventId`: the id the event will have at Google, chosen when it is proposed, so whoever accepts the proposal can
 * name the event it made (to take it back, docs/design/one-line.md 2.7). Left out, one is chosen when it is queued. */
export interface AddInput { account: string; calendarId: string; calendar: string; title: string; when: When; location?: string; notes?: string; repeat?: Repeat; eventId?: string }
export type NewEvent = AddInput & { eventId: string };
/** `before`: when it was as the move was proposed, to compare with Google when the mirror has no version of it. */
export interface MoveInput { account: string; calendarId: string; eventId: string; title: string; etag: string | null; before?: When; when: When; notify: boolean; attendees: number }
/** What the user changed of an event, by hand. `title` is what it was called before; `before`, what the fields changed
 * were. */
export interface EditInput { account: string; calendarId: string; eventId: string; title: string; changes: CalendarFields; etag?: string | null; before?: CalendarFields; notify: boolean; attendees: number }
/** An event the user deleted by hand. `at`: when it was, for the words. */
export interface DeleteInput { account: string; calendarId: string; eventId: string; title: string; at: string; notify: boolean; attendees: number }
export interface RespondInput { account: string; calendarId: string; eventId: string; title: string; response: Response; at: string }

const Instant = Type.String({ maxLength: 40 });
const Day = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const WhenSchema = Type.Union([Type.Object({ start: Instant, end: Instant }), Type.Object({ date: Day, endDate: Day })]);
const Ids = { account: Type.String({ maxLength: 320 }), calendarId: Type.String({ maxLength: 300 }) };
/** Days an event may leave out: a year of them. */
const MOST_SKIPPED = 366;
const Every = Type.Union([Type.Literal("day"), Type.Literal("weekday"), Type.Literal("week"), Type.Literal("month"), Type.Literal("year")]);
const RepeatSchema = Type.Object({ every: Every, until: Type.Optional(Day),
  on: Type.Optional(Type.Array(Type.Union(WEEKDAYS.map((day) => Type.Literal(day))), { minItems: 1, maxItems: 7 })),
  interval: Type.Optional(Type.Integer({ minimum: 1, maximum: 52 })), skip: Type.Optional(Type.Array(Day, { maxItems: MOST_SKIPPED })) });
/** What the fields an edit changes were, as whoever changed them saw them: one that someone else changed since is not
 * written over. The rest of the event may have changed (a guest answered, an earlier edit went out). */
const Were = Type.Optional(Type.Object({ title: Type.Optional(Type.String({ maxLength: 300 })), when: Type.Optional(WhenSchema),
  location: Type.Optional(Type.String({ maxLength: 300 })), notes: Type.Optional(Type.String()) }));
/** Which times of a repeating event a change is for: that one, or that one and all after it (Zirma's own only). */
export type From = "this" | "onwards";
/** The version of what a change is about as whoever proposed it read it: changed since, it is refused. It is the event's
 * (`etag`); for a change from one time on, that of all of it from there (`ownVersion`). */
const ExpectedEtag = Type.Optional(Type.String({ maxLength: 500 }));
const FromSchema = Type.Optional(Type.Union([Type.Literal("this"), Type.Literal("onwards")]));

function checkWhen(when: When): string | null {
  if ("date" in when) return when.endDate < when.date ? "The last day is before the first" : null;
  const start = Date.parse(when.start), end = Date.parse(when.end);
  if (Number.isNaN(start) || Number.isNaN(end)) return "Times must be dates with a time";
  if (end <= start) return "The end is not after the start";
  if (end - start > 14 * 86_400_000) return "Longer than two weeks";
  return null;
}

/** Keep changes to one event in submission order across retries. Other events can still pass it. */
function pendingFor(world: World, account: string, id: string): Outbound[] {
  return listOutbound(world, { module: "calendar", states: ["queued", "sending"] }).filter((change) => {
    const event = change.payload as { account: string; calendarId: string; eventId: string };
    return event.account === account && `${event.calendarId}:${event.eventId}` === id;
  });
}

/** The change that made this event, when Zirma did: waiting to go out, or out already. */
function creationOf(world: World, account: string, id: string): Outbound | undefined {
  return listOutbound(world, { module: "calendar", action: "add", states: ["queued", "sending", "done"] }).findLast((outbound) => {
    const made = outbound.payload as NewEvent;
    return made.account === account && `${made.calendarId}:${made.eventId}` === id;
  });
}

/** Zirma tried to make this event, and was never told whether it did (ai-write.ts). Which one in the calendar it is, if it is
 * there, only the user can say. */
const madeUnsure = (world: World, account: string, id: string): boolean => listOutbound(world, { module: "calendar", action: "add", states: ["unknown"] }).some((outbound) => {
  const made = outbound.payload as NewEvent;
  return made.account === account && `${made.calendarId}:${made.eventId}` === id;
});
const UNSURE = "Google did not say whether this event was made: look in the calendar, and remove it there if it is";

/** An event's id as Google has it. One that was proposed had an id planned for it, by which whoever accepted it knows it;
 * Google's server for an AI takes none and gives its own (ai-write.ts). */
function idAtGoogle(world: World, account: string, id: string): string {
  const creation = creationOf(world, account, id), made = (creation?.result as { id?: unknown } | null | undefined)?.id;
  return creation && typeof made === "string" ? `${(creation.payload as NewEvent).calendarId}:${made}` : id;
}

/** Takes the changes to one account's events, checked already, to where those events are kept. `quiet`: made by the
 * user's own hand, so it is told only when it fails; an edit and a removal always are. */
export interface CalendarWriter {
  add(world: World, input: NewEvent, quiet: boolean): Taken;
  move(world: World, input: MoveInput): Taken;
  edit(world: World, input: EditInput, from?: From): Taken;
  remove(world: World, input: DeleteInput, from?: From): Taken;
}
/** What the writer knows better than whoever asked: it says so in the answer. */
export type Taken = Partial<CalendarWritten>;

/** Puts a change in the queue for Google (`deliverCalendar`), behind the earlier ones to the same event. */
function queue(world: World, action: "add" | "move" | "edit" | "delete" | "respond", payload: NewEvent | MoveInput | EditInput | DeleteInput | RespondInput,
  preview: string, { quiet = false, afterId }: { quiet?: boolean; afterId?: string } = {}): Taken {
  const last = pendingFor(world, payload.account, `${payload.calendarId}:${payload.eventId}`).at(-1)?.id;
  return { queued: enqueueOutbound(world, { module: "calendar", action, afterId: last ?? afterId, payload, preview, idempotent: true, quiet }).id };
}

const googleWriter: CalendarWriter = {
  add: (world, input, quiet) => queue(world, "add", input, SAY[userLocale(world)].add(input), { quiet }),
  move: (world, input) => queue(world, "move", input, SAY[userLocale(world)].move(input)),
  edit: (world, input) => queue(world, "edit", input, SAY[userLocale(world)].edit(input), { quiet: true }),
  // A mirror refresh can find an add whose POST is still waiting for a retry, so taking the event back must be
  // delivered after the last attempt at creating it.
  remove: (world, input) => queue(world, "delete", input, SAY[userLocale(world)].delete(input),
    { quiet: true, afterId: creationOf(world, input.account, `${input.calendarId}:${input.eventId}`)?.id }),
};
const writerFor = (account: string): CalendarWriter => (account === OWN ? ownWriter : googleWriter);

/** The writable calendar entry for this account and id, only when the account itself lets Zirma write. */
function writableCalendar(world: World, account: string, calendarId: string) {
  const access = source(world, account);
  return access?.canWrite ? access.calendars.find((candidate) => candidate.id === calendarId && candidate.writable) : undefined;
}

export const calendarOps = [
  defineOp({
    name: "calendar.add",
    input: Type.Object({ ...Ids, calendar: Type.String({ maxLength: 120 }), title: Type.String({ minLength: 1, maxLength: 300 }), when: WhenSchema,
      location: Type.Optional(Type.String({ maxLength: 300 })), notes: Type.Optional(Type.String({ maxLength: NOTES_MAX })), repeat: Type.Optional(RepeatSchema),
      eventId: Type.Optional(Type.String({ pattern: "^[0-9a-v]{5,64}$" })) }),
    run(world, input) {
      refuseBadTime(input.when as When);
      return writerFor(input.account).add(world, { ...begun(input as AddInput), eventId: input.eventId ?? newEventId() }, false);
    },
  }),
  defineOp({
    name: "calendar.move",
    input: Type.Object({ ...Ids, eventId: Type.String({ maxLength: 1024 }), title: Type.String({ maxLength: 300 }), etag: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
      before: Type.Optional(WhenSchema), when: WhenSchema, notify: Type.Boolean(), attendees: Type.Integer({ minimum: 0 }) }),
    stillAsProposed: (world, input) => refuseMoved(world, input as MoveInput),
    run(world, input) {
      if (!acceptingProposal()) refuseMoved(world, input as MoveInput);
      refuseBadTime(input.when as When);
      return writerFor(input.account).move(world, input as MoveInput);
    },
  }),
  defineOp({
    name: "calendar.respond",
    input: Type.Object({ ...Ids, eventId: Type.String({ maxLength: 1024 }), title: Type.String({ maxLength: 300 }),
      response: Type.Union(RESPONSES.map((response) => Type.Literal(response))), at: Type.String({ maxLength: 60 }) }),
    // Not a writer's: only an account elsewhere has invitations.
    run: (world, input) => queue(world, "respond", input as RespondInput, SAY[userLocale(world)].respond(input as RespondInput)),
  }),
  // A proposed event, moved by the user's own hand while the proposal waits (dragged on the calendar page): the step
  // keeps what it adds or moves and takes the new time, its preview is written again, and the summary says so,
  // since Zirma's own words there may name the old time. Of an event that repeats, `day` is which of its times it was,
  // by the rule: the hours change for all of them, the day for those on the same day of the week.
  defineOp({
    name: "calendar.retime",
    input: Type.Object({ proposal: Type.String({ minLength: 1, maxLength: 64 }), step: Type.Integer({ minimum: 0, maximum: 19 }), when: WhenSchema, day: Type.Optional(Day) }),
    run(world, input): { ok: true } {
      let proposal: Proposal;
      try { proposal = getProposal(world, input.proposal); } catch { throw proposalGone(); }
      const step = proposal.steps[input.step];
      if (proposal.state !== "open" || !step || (step.op !== "calendar.add" && step.op !== "calendar.move")) throw proposalGone();
      refuseBadTime(input.when as When);
      const locale = userLocale(world);
      const next = step.op === "calendar.add" ? retimed(step.input as AddInput, input.when as When, input.day) : { ...(step.input as MoveInput), when: input.when as When };
      const { repeat } = next as AddInput;
      const preview = "etag" in next ? clashesOfOwn(world, SAY[locale].move(next), next, `${next.calendarId}:${next.eventId}`) : clashesOfOwn(world, SAY[locale].add(next), next);
      // One line per event the user moved, the newest in place of an older one.
      const lead = SAY[locale].movedLead(next.title);
      const note = SAY[locale].moved(next.title, next.when, repeat);
      const summary = [...proposal.summary.split("\n").filter((line) => !line.startsWith(lead)), note].filter(Boolean).join("\n");
      try {
        amendProposal(world, proposal.id, input.step, { ...step, input: next, preview }, summary);
      } catch (error) {
        if (error instanceof ProposalStateError) throw proposalGone();
        throw error;
      }
      return { ok: true };
    },
  }),
  // The user's own hand, from the calendar page. What they may change is checked against the mirror here, not taken
  // from the device; a refusal is a code the page has words for.
  defineOp({
    name: "calendar.create",
    input: Type.Object({ ...Ids, title: Type.String({ minLength: 1, maxLength: 300 }), when: WhenSchema,
      location: Type.Optional(Type.String({ maxLength: 300 })), notes: Type.Optional(Type.String({ maxLength: NOTES_MAX })), repeat: Type.Optional(RepeatSchema) }),
    run(world, input): CalendarWritten {
      const calendar = writableCalendar(world, input.account, input.calendarId);
      if (!calendar) throw notWritable();
      const title = input.title.trim();
      if (!title) throw new Refused("invalid", "An event needs a title", { field: "title" });
      refuseBadTime(input.when as When);
      const location = input.location?.trim(), notes = input.notes?.trim();
      const payload: NewEvent = {
        account: input.account, calendarId: calendar.id, calendar: calendar.name, title, ...begun({ when: input.when as When, repeat: input.repeat as Repeat | undefined }),
        ...(location ? { location } : {}), ...(notes ? { notes } : {}), eventId: newEventId(),
      };
      const taken = writerFor(input.account).add(world, payload, true);
      colourSeries(world, input.account, [title]);
      return { id: `${calendar.id}:${payload.eventId}`, changed: true, ...taken, k: colourOf(world, input.account, calendar.id, title) };
    },
  }),
  defineOp({
    name: "calendar.edit",
    input: Type.Object({ account: Ids.account, id: Type.String({ maxLength: 300 }), expectedEtag: ExpectedEtag, were: Were, title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })), when: Type.Optional(WhenSchema),
      location: Type.Optional(Type.String({ maxLength: 300 })), notes: Type.Optional(Type.String({ maxLength: GOOGLE_NOTES_MAX })), from: FromSchema }),
    stillAsProposed: (world, input) => refuseChanged(world, input),
    run(world, input): CalendarWritten {
      refuseOnwards(input);
      const row = eventIn(world, input.account, input.id);
      if (!row) throw eventGone();
      if (!writableCalendar(world, row.account, row.calendar_id)) throw notWritable();
      if (row.organizer_self !== 1) throw notOrganizer();
      if (!acceptingProposal()) refuseChanged(world, input);
      const title = input.title?.trim();
      const before = fieldsOf(world, row);
      const changes: EditInput["changes"] = {
        ...(title && title !== before.title ? { title } : {}), ...(input.when ? { when: input.when as When } : {}),
        ...(input.location !== undefined ? { location: input.location.trim() } : {}), ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      };
      // Nothing changed is no refusal: there is nothing to write.
      if (!Object.keys(changes).length) return { id: row.id, changed: false };
      if (changes.when) refuseBadTime(changes.when);
      if (row.account === OWN && (changes.notes?.length ?? 0) > NOTES_MAX) throw new Refused("invalid", `Notes in Zirma's own calendar are ${NOTES_MAX} characters at most`, { field: "notes" });
      for (const key of Object.keys(before) as (keyof CalendarFields)[]) if (!(key in changes)) delete before[key];
      refuseOverwriting(before, changes, input.were);
      const payload: EditInput = {
        etag: row.etag, before,
        account: row.account, calendarId: row.calendar_id, eventId: eventIdOf(row), title: row.title, changes,
        notify: row.attendees > 1, attendees: row.attendees,
      };
      const written = { id: row.id, changed: true, ...writerFor(row.account).edit(world, payload, input.from) };
      if (!changes.title) return written;
      colourSeries(world, row.account, [changes.title]);
      return { ...written, k: colourOf(world, row.account, row.calendar_id, changes.title) };
    },
  }),
  defineOp({
    name: "calendar.delete",
    input: Type.Object({ account: Ids.account, id: Type.String({ maxLength: 300 }), expectedEtag: ExpectedEtag, from: FromSchema }),
    stillAsProposed: (world, input) => refuseChanged(world, input),
    run(world, input): CalendarWritten {
      refuseOnwards(input);
      const row = eventIn(world, input.account, input.id) ?? eventIn(world, input.account, idAtGoogle(world, input.account, input.id));
      const locale = userLocale(world);
      const remove = (payload: DeleteInput) => ({ id: input.id, changed: true, ...writerFor(input.account).remove(world, payload, input.from) });
      if (!row) {
        // Added a moment ago and not in the mirror yet: still theirs to take back.
        const creation = creationOf(world, input.account, input.id);
        if (madeUnsure(world, input.account, input.id)) throw new Refused("state", UNSURE, { unsure: true });
        if (!creation) throw eventGone();
        const made = creation.payload as NewEvent;
        return remove({ account: made.account, calendarId: made.calendarId, eventId: made.eventId, title: made.title, at: format(made.when, locale), notify: false, attendees: 0 });
      }
      if (!writableCalendar(world, row.account, row.calendar_id)) throw notWritable();
      if (row.organizer_self !== 1) throw notOrganizer();
      if (!acceptingProposal()) refuseChanged(world, input);
      return remove({
        account: row.account, calendarId: row.calendar_id, eventId: eventIdOf(row), title: row.title, at: whenWas(row, locale),
        notify: row.attendees > 1, attendees: row.attendees,
      });
    },
  }),
  // A change to Zirma's own calendar, taken back as a whole (`CalendarWritten.undo`; for a proposal's, its id).
  defineOp({
    name: "calendar.undo",
    input: Type.Object({ change: Type.String({ minLength: 1, maxLength: 64 }) }),
    run(world, input): { ok: true } {
      undoOwn(world, input.change);
      return { ok: true };
    },
  }),
];

/** Why a change typed on the calendar page is not taken (docs/design/refusals.md): the event is no longer there; the
 * calendar may not be changed, or someone else organizes the event (`detail.organizer`); its times make no event
 * (`detail.field` is `when`) or it has no title. The page has its own words for each. */
const eventGone = () => new Refused("missing", "That event is gone");
const proposalGone = () => new Refused("missing", "That proposal or its step is no longer open");
const notWritable = () => new Refused("no_permission", "Zirma may not change this calendar");
const notOrganizer = () => new Refused("no_permission", "Someone else organizes this event", { organizer: false });
/** Elsewhere a repeating event is changed one time at a time. */
function refuseOnwards({ account, from }: { account: string; from?: From }): void {
  if (from === "onwards" && account !== OWN) throw new Refused("invalid", "Only events in Zirma's own calendar are changed from one time on", { field: "from" });
}
/** One that is gone is for the change itself to say. */
function refuseChanged(world: World, { account, id, expectedEtag, from }: { account: string; id: string; expectedEtag?: string; from?: From }): void {
  if (expectedEtag === undefined) return;
  const row = eventIn(world, account, id);
  if (row && (account === OWN ? ownVersion(world.db, id, from === "onwards") : row.etag) !== expectedEtag) throw new Refused("changed", "The event changed since this was proposed");
}
/** A move in Google is held against its version when it is delivered. */
function refuseMoved(world: World, { account, calendarId, eventId, etag }: MoveInput): void {
  if (account === OWN && etag) refuseChanged(world, { account, id: `${calendarId}:${eventId}`, expectedEtag: etag });
}
/** What an event says now: as last read, with the user's own changes still on their way to it. */
function fieldsOf(world: World, row: MirrorRow): CalendarFields {
  const fields: CalendarFields = {
    title: row.title, location: row.location ?? "", notes: row.notes ?? "",
    when: row.start_at === null || row.end_at === null ? { date: row.start_date, endDate: row.end_date }
      : { start: new Date(row.start_at).toISOString(), end: new Date(row.end_at).toISOString() },
  };
  for (const entry of pendingFor(world, row.account, row.id)) {
    if (entry.action === "edit") Object.assign(fields, (entry.payload as EditInput).changes);
    if (entry.action === "move") fields.when = (entry.payload as MoveInput).when;
  }
  return fields;
}
/** `before`: the fields an edit changes, as they are now. One that is by now as the edit would have it is no clash. */
function refuseOverwriting(before: CalendarFields, changes: CalendarFields, were: CalendarFields = {}): void {
  const now: CalendarFields = {}, { when, ...words } = before;
  if (when && were.when && ![were.when, changes.when!].some((one) => sameWhen(when, one))) now.when = when;
  for (const key of Object.keys(words) as (keyof typeof words)[]) {
    if (were[key] !== undefined && ![were[key], changes[key]!].some((one) => one.trim() === words[key]!.trim())) now[key] = words[key];
  }
  if (Object.keys(now).length) throw new Refused("changed", "Someone else changed this meanwhile", { now });
}
function refuseBadTime(when: When): void {
  const problem = checkWhen(when);
  if (problem) throw new Refused("invalid", problem, { field: "when" });
}

const noTimes = () => new Refused("invalid", "It would have no times: check the days it is on, the days left out and the last day", { field: "repeat" });
/** A new event as it will be: the first time of one that repeats is one it has. */
function begun<E extends Pick<AddInput, "when" | "repeat">>(event: E): E {
  if (!event.repeat) return event;
  const first = beginning({ when: event.when, repeat: event.repeat }, here());
  if (!first) throw noTimes();
  return { ...event, ...first };
}
/** A proposed event put at another time by hand; `day`: which time of one that repeats was. */
function retimed(event: AddInput, when: When, day?: string): AddInput {
  if (!event.repeat) return { ...event, when };
  const moved = carried({ when: event.when, repeat: event.repeat }, here(), day ?? dayOf(wallsIn(event.when, here()).starts), when);
  if (typeof moved === "string") throw dayRefusal(moved);
  return begun({ ...event, ...moved });
}

/** What a device reads when the user opens one event to change it: its description is not in the snapshot. */
export const calendarQueries = [
  defineQuery({
    name: "calendar.event",
    input: Type.Object({ account: Ids.account, id: Type.String({ maxLength: 300 }) }),
    run(world, input) {
      const row = eventIn(world, input.account, input.id);
      if (!row) throw eventGone();
      return { notes: fieldsOf(world, row).notes! };
    },
  }),
];

/** The calendar changes Google has not answered yet, as the page draws them over the mirror. */
export function pendingChanges(world: World): CalendarPending[] {
  return listOutbound(world, { module: "calendar", states: ["queued", "sending"] }).flatMap((outbound): CalendarPending[] => {
    const asking = asksUser(outbound) ? { asking: true } : {};
    if (outbound.action === "add") {
      const add = outbound.payload as AddInput & { eventId: string };
      const k = colourOf(world, add.account, add.calendarId, add.title);
      return [{ id: `${add.calendarId}:${add.eventId}`, account: add.account, calendarId: add.calendarId, added: true, title: add.title, when: add.when, ...(add.location ? { location: add.location } : {}), ...(k ? { k } : {}), ...asking }];
    }
    if (outbound.action === "move") {
      const move = outbound.payload as MoveInput;
      return [{ id: `${move.calendarId}:${move.eventId}`, account: move.account, calendarId: move.calendarId, added: false, when: move.when, ...asking }];
    }
    if (outbound.action === "delete") {
      const gone = outbound.payload as DeleteInput;
      return [{ id: `${gone.calendarId}:${gone.eventId}`, account: gone.account, calendarId: gone.calendarId, added: false, removed: true }];
    }
    if (outbound.action === "edit") {
      const edit = outbound.payload as EditInput;
      const { title, when, location } = edit.changes;
      const k = title !== undefined ? colourOf(world, edit.account, edit.calendarId, title) : undefined;
      return [{ id: `${edit.calendarId}:${edit.eventId}`, account: edit.account, calendarId: edit.calendarId, added: false,
        ...(title !== undefined ? { title } : {}), ...(when ? { when } : {}), ...(location !== undefined ? { location } : {}), ...(k ? { k } : {}), ...asking }];
    }
    return [];
  });
}

/** An instant as a run says it, and back: "2026-11-19T14:00" in the home node's local time. */
const localMinute = (instant: string) => `${localDate(instant)}T${localTime(instant)}`;
function localInstant(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, y, m, d, h, min] = match.map(Number);
  return new Date(y, m - 1, d, h, min).toISOString();
}

const SKIP = "^\\d{4}-\\d{2}-\\d{2}(/\\d{4}-\\d{2}-\\d{2})?$";
/** The days a run says an event is not on, one by one. */
function skipped(spans: readonly string[]): string[] {
  const days = new Set<string>();
  for (const span of spans) {
    const [first, last = first] = span.split("/");
    if (Number.isNaN(Date.parse(first)) || Number.isNaN(Date.parse(last)) || last < first) throw new Refused("invalid", `skip has no such days: ${span}`);
    if (days.size + daysFrom(first, last) >= MOST_SKIPPED) throw new Refused("invalid", "skip is for days off within the time it repeats, not for when it has ended (that is until)");
    for (let day = first; day <= last; day = plusDays(day, 1)) days.add(day);
  }
  return [...days].sort();
}
/** How a run says a new event repeats. Days of the week alone are enough to mean every week. */
function repeatFrom({ repeat, on, every_weeks: interval, until, skip }: { repeat?: Repeat["every"]; on?: Repeat["on"]; every_weeks?: number; until?: string; skip?: string[] }): Repeat | undefined {
  const every = repeat ?? (on || interval ? "week" : undefined);
  if (!every) {
    if (until || skip?.length) throw new Refused("invalid", "until and skip are only for an event that repeats");
    return undefined;
  }
  if ((on || interval) && every !== "week") throw new Refused("invalid", "on and every_weeks go with repeat week");
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Refused("invalid", "until is YYYY-MM-DD");
  const out = skip?.length ? skipped(skip) : [];
  return { every, ...(on ? { on: WEEKDAYS.filter((day) => on.includes(day)) } : {}), ...(interval && interval > 1 ? { interval } : {}), ...(until ? { until } : {}), ...(out.length ? { skip: out } : {}) };
}

/** How long a new event lasts when only its start was given: the user corrects it on the proposal, not in a question. */
const DEFAULT_MINUTES = 60;

/** `lasting`: minutes an event with a start and no end is given (a new event); without it, both are needed. */
function whenFrom(params: { start?: string; end?: string; date?: string; end_date?: string }, lasting?: number): When {
  if (params.date) return { date: params.date, endDate: params.end_date ?? params.date };
  const start = params.start ? localInstant(params.start) : null;
  const end = params.end ? localInstant(params.end)
    : start && lasting && params.end === undefined ? new Date(Date.parse(start) + lasting * 60_000).toISOString() : null;
  if (!start || !end) throw new Refused("invalid", "Give start and end as YYYY-MM-DDTHH:MM (local time), or date (and end_date) for whole days.", { field: "when" });
  return { start, end };
}

/** An event of an account; one of Zirma's own is there on days the mirror does not hold too. */
const eventIn = (world: World, account: string, id: string): MirrorRow | null =>
  world.db.prepare("SELECT * FROM calendar_events WHERE account = ? AND id = ?").get(account, id) as MirrorRow | undefined ?? (account === OWN ? ownRow(world.db, id) : null);
const eventIdOf = (row: MirrorRow) => row.id.slice(row.calendar_id.length + 1);
/** What a run calls the event picked on the page its message came from. An event's id can hold the account's address, so a
 * request never says it (server turn-prompt.ts). */
export const SELECTED = "selected";
/** An event's id as a run names it. */
function idOf(world: World, named: string): string {
  const id = named.trim().replace(/^calendar:/, "");
  if (id !== SELECTED) return id;
  const picked = askedWith(world)?.selection?.id;
  if (!picked?.startsWith("calendar:")) throw new Refused("missing", "No event was selected on the page this message came from. Use calendar_list for ids.");
  return picked.slice("calendar:".length);
}
/** What the user reads of the event a call names. */
const titleOf = (world: World, named: string): string => eventRow(world, named)?.title ?? (named === SELECTED ? "" : named);
const eventRow = (world: World, ref: string): MirrorRow | null =>
  world.db.prepare("SELECT * FROM calendar_events WHERE id = ? ORDER BY account LIMIT 1").get(ref) as MirrorRow | undefined ?? ownRow(world.db, ref);
const whenIn = (row: MirrorRow): When => (row.start_at
  ? { start: new Date(row.start_at).toISOString(), end: new Date(row.end_at!).toISOString() } : { date: row.start_date, endDate: row.end_date });
/** When an event is, in a few words. */
function whenWas(row: MirrorRow, locale: Locale): string {
  return row.start_at
    ? new Date(row.start_at).toLocaleString(localeTag(locale), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    : row.start_date;
}
const source = (world: World, account: string) => everySource(world).find((candidate) => candidate.account === account) ?? null;
/** What a run may propose to change: in a calendar the page may change, of an account the user let Zirma's AI change. */
const writableByAi = (world: World, reach: ToolReach, { account, calendar_id: id }: MirrorRow) => !!writableCalendar(world, account, id) && (account === OWN || aiMay(reach.services, account, "calWrite"));
/** The timed events of `events` that run into a time (not ones the user declined). `except`: the event being changed, or
 * all the times of one. */
function overlapping(events: readonly CalendarEvent[], when: When, except?: string): Array<{ title: string; time: string }> {
  if ("date" in when) return [];
  const from = Date.parse(when.start), to = Date.parse(when.end);
  return events.filter((event) => event.start && event.end && Date.parse(event.start) < to && Date.parse(event.end) > from && event.response !== "declined"
    && (!except || (event.id !== except && event.recurring !== except))).slice(0, 3)
    .map((event) => ({ title: event.title, time: `${localTime(event.start!)}–${localTime(event.end!)}` }));
}
/** The days a time, or every time of an event that repeats, is looked at for what it runs into: of one that repeats,
 * those the mirror holds. */
function daysOf(world: World, { when, repeat }: { when: When; repeat?: Repeat }): { from: string; to: string } {
  if (repeat) return mirrorWindow(localDate(world.now()));
  return "date" in when ? { from: when.date, to: when.endDate } : { from: localDate(when.start), to: localDate(when.end) };
}
/** A step's words with the events it would overlap, so both the user and the run see a clash without anyone having to
 * spot it. */
function withClashes(world: World, preview: string, { when, repeat }: { when: When; repeat?: Repeat }, events: readonly CalendarEvent[], except?: string, zone = here()): string {
  const { from, to } = mirrorWindow(localDate(world.now()));
  const times = repeat ? timesOf({ when, repeat }, zone, from, to).map((time) => time.when) : [when];
  const clashes = times.flatMap((time) => { const met = overlapping(events, time, except); return met.length ? [{ time, events: met }] : []; });
  if (!clashes.length) return preview;
  const [{ time, events: met }] = clashes;
  return preview + SAY[userLocale(world)].clash({ events: met, ...(repeat ? { day: time } : {}), times: clashes.length, until: to });
}
/** The same for a step a run proposes: against the calendar as it is now, and saying so when it could not be read. */
async function clashesNow(world: World, reach: ToolReach, preview: string, event: { when: When; repeat?: Repeat }, except?: string, zone?: string): Promise<string> {
  if ("date" in event.when) return preview;
  const { from, to } = daysOf(world, event), seen = await seenAround(world, reach, from, to);
  return withClashes(world, preview, event, seen.events, except, zone) + (seen.left || seen.unread.some((one) => one.why !== "off") ? SAY[userLocale(world)].unchecked : "");
}
/** And for one the user puts at another time by hand, on the page that draws them all. Its words are read by the run
 * too, so they name only events Zirma keeps itself. */
function clashesOfOwn(world: World, preview: string, event: { when: When; repeat?: Repeat }, except?: string): string {
  const { from, to } = daysOf(world, event);
  return withClashes(world, preview, event, eventsBetween(world, from, to).filter((one) => one.account === OWN), except);
}

/** Words that say what kind of thing it is, not which one: two meetings are not the same for both being 开会. */
const GENERIC = new Set(["开会", "会议", "见面", "吃饭", "午饭", "晚饭", "meeting", "call", "sync", "lunch", "dinner", "with"]);
/** Whether two titles name the same thing: the same letters, or sharing a name (two pairs of Chinese characters, or
 * a word of three letters or more) beyond the generic words ("和张伟开会" and "和张伟同步"; not "和导师开会" and "组会"). */
export function sameTitle(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (plain(a) && plain(a) === plain(b)) return true;
  const parts = (text: string) => {
    const words = (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).map((word) => `w:${word}`);
    const pairs = (text.match(/\p{Script=Han}+/gu) ?? []).flatMap((run) => Array.from({ length: Math.max(0, run.length - 1) }, (_, i) => `h:${run.slice(i, i + 2)}`));
    return new Set([...words, ...pairs].filter((part) => !GENERIC.has(part.slice(2))));
  };
  const theirs = parts(b);
  const shared = [...parts(a)].filter((part) => theirs.has(part));
  return shared.some((part) => part.startsWith("w:")) || shared.length >= 2;
}

/** An event there already that the new one would repeat: one with a title naming the same thing, starting the same
 * minute (timed) or on the same days (all-day). Declined ones do not count; another meeting at that time is a clash,
 * which the step names, not a twin. */
function sameEvent(events: readonly CalendarEvent[], title: string, when: When): { title: string; at: string } | null {
  const twin = events.find((event) => event.response !== "declined" && sameTitle(title, event.title) && ("date" in when
    ? event.allDay && event.startDate === when.date && event.endDate === when.endDate
    : !!event.start && Date.parse(event.start) === Date.parse(when.start)));
  if (!twin) return null;
  return { title: twin.title, at: twin.start ? `${twin.startDate} ${localTime(twin.start)}–${localTime(twin.end!)}` : twin.startDate };
}

const NO_WRITE = `The user has not let you change this calendar. Tell them they can turn on “Calendar: add and change” and ${AI_SWITCH} for the account in Settings → Accounts.`;
const PROPOSE_ONLY = "Changing the calendar is never done directly: put this call in `propose`, and it happens when the user accepts.";

/** The event a run names, as it is now: one of Zirma's own, or one Google is asked for. Its id may come as a page or a
 * todo gives it, with the module's name before it. */
export async function eventNow(world: World, reach: ToolReach, named: string): Promise<MirrorRow> {
  const ref = idOf(world, named);
  let row: MirrorRow | null;
  try { row = ownTold(world, ref) ?? await liveEvent(world, reach, ref); } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    throw new Refused("state", `The event could not be read in Google Calendar just now (${error.message}).`);
  }
  if (!row) throw new Refused("missing", `No event ${ref} in a calendar you may read. Use calendar_list for ids.`);
  return row;
}

/** The calendars a run may propose to put something in, the user's main one first: those the page may change too, by the
 * names Google gave for them just now. One that could not be read goes by its account. */
function writableNow(world: World, reach: ToolReach, seen: Seen): Array<{ account: string; id: string; name: string }> {
  return everySource(world).filter((one) => one.canWrite && (one.account === OWN || aiMay(reach.services, one.account, "calWrite"))).flatMap(({ account, calendars }) =>
    calendars.filter((calendar) => calendar.writable).flatMap(({ id, name }) => {
      if (account === OWN) return [{ account, id, name }];
      const live = seen.calendars.find((calendar) => calendar.account === account && calendar.id === id);
      return live ? [live] : id === account ? [{ account, id, name: account }] : [];
    }));
}

/** One of Zirma's own events by its id, as a run is told of it; refused when its service may not be (core `mayTell`). */
function ownTold(world: World, ref: string): MirrorRow | null {
  const row = ownRow(world.db, ref);
  if (row && !mayTell(world, ...ownRefs(row))) throw new Refused("no_permission", leftOut(1, "event")[0]!);
  return row;
}

/** An event of Zirma's own calendar, which is the only one a run may propose to change or delete. */
function ownEvent(world: World, named: string): MirrorRow {
  const ref = idOf(world, named);
  const row = ownTold(world, ref);
  if (row) return row;
  if (ref.startsWith(`${OWN}:`)) throw new Refused("missing", `No event ${ref} in the calendar. Use calendar_list for ids.`);
  throw new Refused("no_permission", "This event is in the user's Google Calendar, and only one Zirma keeps itself can be changed or deleted from here. calendar_move can propose another time for it; for anything else, tell them they can do it on the Calendar page.");
}
/** The version a proposed change to one of Zirma's own events is held against at the yes. */
const versionOf = (world: World, row: MirrorRow, onwards: boolean) => {
  const version = ownVersion(world.db, row.id, onwards);
  return version ? { expectedEtag: version } : {};
};
const Onwards = Type.Optional(Type.Boolean({ description: "true: this time and every later one. Left out: this time only." }));
const Times = {
  start: Type.Optional(Type.String({ description: "Start, YYYY-MM-DDTHH:MM in the user's local time" })),
  end: Type.Optional(Type.String({ description: "End, YYYY-MM-DDTHH:MM" })),
  date: Type.Optional(Type.String({ description: "For a whole-day event instead: YYYY-MM-DD" })),
  end_date: Type.Optional(Type.String({ description: "Last day of a whole-day event, if more than one" })),
};

export const calendarWriteTools = [
  defineTool({
    name: "calendar_add",
    label: "Add to calendar",
    description: "Add an event to the user's calendar, or hold time for something (a todo, focus work); with repeat, one event that repeats. Only through `propose`: it happens when the user accepts. Goes to their main Google calendar, or, when none may be changed, to the calendar Zirma keeps itself (called Zirma), unless you name another they can change. The step says which of their events it overlaps.",
    level: "external",
    parameters: Type.Object({
      title: Type.String({ maxLength: 300 }), ...Times,
      end: Type.Optional(Type.String({ description: "End, YYYY-MM-DDTHH:MM. Unknown: leave it out (one hour is assumed) and say so in the proposal's summary; do not ask." })),
      location: Type.Optional(Type.String({ maxLength: 300 })),
      notes: Type.Optional(Type.String({ maxLength: NOTES_MAX, description: "Description" })),
      calendar: Type.Optional(Type.String({ description: "Calendar name, if not their main one" })),
      repeat: Type.Optional(Type.Union([Type.Literal("day"), Type.Literal("weekday"), Type.Literal("week"), Type.Literal("month"), Type.Literal("year")], {
        description: "For something that repeats (\"每周二组会\", \"every weekday standup\"): every day, every weekday (Mon–Fri), every week, every month or every year, starting at start. One event that repeats, never one event per time. A timetable is one call per class; a class at two different hours is two calls.",
      })),
      on: Type.Optional(Type.Array(Type.Union(WEEKDAYS.map((day) => Type.Literal(day))), { minItems: 1, maxItems: 7, description: "With repeat week, the days it is on when there are several: [\"MO\", \"WE\", \"FR\"]. All at the same hour." })),
      every_weeks: Type.Optional(Type.Integer({ minimum: 1, maximum: 52, description: "With repeat week: 2 for every other week" })),
      until: Type.Optional(Type.String({ description: "Last day it repeats, YYYY-MM-DD. A number of times (\"14 weeks\"): work out the last day. Not said: leave it out, it then repeats for good, and the step says that no last day was given; do not ask." })),
      skip: Type.Optional(Type.Array(Type.String({ pattern: SKIP }), { maxItems: 60, description: "Days it is not on (holidays, a break): YYYY-MM-DD, or a first and last day as YYYY-MM-DD/YYYY-MM-DD" })),
      again: Type.Optional(Type.Boolean({ description: "true only when the user means another event than the one already in the calendar at that time" })),
    }),
    describe: (_world, params) => params.title,
    execute: () => PROPOSE_ONLY,
    async pin(world, params, reach) {
      const asked = whenFrom(params, DEFAULT_MINUTES);
      refuseBadTime(asked);
      const { when, repeat } = begun({ when: asked, repeat: repeatFrom(params) });
      const { from, to } = daysOf(world, { when }), seen = await seenAround(world, reach, from, to);
      // A model that did not read the calendar first would add what is there already ("meet Sam on Friday at 2 pm").
      const twin = params.again ? null : sameEvent(seen.events, params.title, when);
      if (twin) throw new Refused("exists", `Not proposed: the calendar already has “${twin.title}” ${twin.at}. If that is the event the user means, propose nothing and tell them it is there. Only if it is another event, call calendar_add again with again: true.`);
      const options = writableNow(world, reach, seen);
      const target = params.calendar
        ? options.find((calendar) => calendar.name.toLowerCase() === params.calendar!.toLowerCase()) ?? options.find((calendar) => calendar.name.toLowerCase().includes(params.calendar!.toLowerCase()))
        : options[0];
      if (!target) throw new Refused("missing", `No calendar called ${params.calendar} that Zirma may change. Ones it may: ${options.map((calendar) => calendar.name).join(", ") || "none"}.`);
      const input: AddInput = {
        account: target.account, calendarId: target.id, calendar: target.name, title: params.title.trim(), when,
        ...(params.location ? { location: params.location } : {}), ...(params.notes ? { notes: params.notes } : {}), ...(repeat ? { repeat } : {}),
        eventId: newEventId(),
      };
      return { op: "calendar.add", input, preview: await clashesNow(world, reach, SAY[userLocale(world)].add(input), input) };
    },
  }),
  defineTool({
    name: "calendar_move",
    label: "Move event",
    description: "Move an event the user organizes to another time (guests are told); of one that repeats, only that time. Only through `propose`. The event is its id in brackets from calendar_list. For someone else's meeting, propose an answer with calendar_respond instead.",
    level: "external",
    parameters: Type.Object({ event: Type.String({ description: "The event's id from calendar_list" }), ...Times }),
    describe: (world, params) => titleOf(world, params.event),
    execute: () => PROPOSE_ONLY,
    async pin(world, params, reach) {
      const row = await eventNow(world, reach, params.event);
      if (!writableByAi(world, reach, row)) throw new Refused("no_permission", NO_WRITE);
      if (row.organizer_self !== 1) throw new Refused("no_permission", "The user does not organize this event, so it cannot be moved for everyone. Propose an answer (calendar_respond), or suggest they ask the organizer.", { organizer: false });
      const when = whenFrom(params);
      refuseBadTime(when);
      const input: MoveInput = {
        account: row.account, calendarId: row.calendar_id, eventId: eventIdOf(row), title: row.title, etag: row.etag, before: fieldsOf(world, row).when, when,
        notify: row.attendees > 1, attendees: row.attendees,
      };
      return { op: "calendar.move", input, preview: await clashesNow(world, reach, SAY[userLocale(world)].move(input), input, row.id) };
    },
  }),
  defineTool({
    name: "calendar_change",
    label: "Change event",
    description: "Change an event Zirma keeps itself (its id starts with zirma:): its title, time, place or description, each only if named. For one that repeats, that time only, or with onwards that time and every later one (\"from now on on Thursdays\", \"the class is in room 5 now\"). One call per event for all that changes about it. Only through `propose`.",
    level: "external",
    parameters: Type.Object({
      event: Type.String({ description: "The event's id from calendar_list: of one that repeats, the time it is about, or the first one that changes" }),
      onwards: Onwards, title: Type.Optional(Type.String({ maxLength: 300 })), ...Times,
      start: Type.Optional(Type.String({ description: "New start, YYYY-MM-DDTHH:MM. With onwards, another day than it is on now moves every later time on that day of the week." })),
      end: Type.Optional(Type.String({ description: "New end, YYYY-MM-DDTHH:MM; left out, it lasts as long as before" })),
      location: Type.Optional(Type.String({ maxLength: 300, description: "\"\" takes it away" })),
      notes: Type.Optional(Type.String({ maxLength: NOTES_MAX, description: "The whole new description; \"\" takes it away" })),
    }),
    describe: (world, params) => titleOf(world, params.event),
    execute: () => PROPOSE_ONLY,
    async pin(world, params, reach) {
      const row = ownEvent(world, params.event), now = whenIn(row);
      const lasts = "start" in now ? (Date.parse(now.end) - Date.parse(now.start)) / 60_000 : DEFAULT_MINUTES;
      const when = params.start || params.date || params.end ? whenFrom({ ...params, start: params.start ?? ("start" in now ? localMinute(now.start) : undefined) }, lasts) : undefined;
      if (when) refuseBadTime(when);
      const title = params.title?.trim(), location = params.location?.trim(), notes = params.notes?.trim();
      const changes: EditInput["changes"] = {
        ...(title && title !== row.title ? { title } : {}), ...(when && JSON.stringify(when) !== JSON.stringify(now) ? { when } : {}),
        ...(location !== undefined && location !== (row.location ?? "") ? { location } : {}), ...(notes !== undefined && notes !== (row.notes ?? "") ? { notes } : {}),
      };
      if (!Object.keys(changes).length) throw new Refused("invalid", "Nothing would change: name the new title, time, location or notes");
      const later = params.onwards ? ownOnwards(world.db, eventIdOf(row), changes.when) : null;
      const words = SAY[userLocale(world)].change({ title: row.title, at: now, onwards: !!later, changes, ...(later?.days ? { days: later.days } : {}), ...(later?.clock ? { clock: true } : {}) });
      return {
        op: "calendar.edit", input: { account: row.account, id: row.id, ...versionOf(world, row, !!later), ...changes, ...(later ? { from: "onwards" } : {}) },
        preview: !changes.when ? words : later ? await clashesNow(world, reach, words, later.asked, later.series, later.zone) : await clashesNow(world, reach, words, { when: changes.when }, row.id),
        ...(changes.notes ? { detail: changes.notes } : {}),
      };
    },
  }),
  defineTool({
    name: "calendar_remove",
    label: "Delete event",
    description: "Delete an event Zirma keeps itself (its id starts with zirma:). For one that repeats, that time only (\"no class next Wednesday\"), or with onwards that time and every later one (\"I dropped that class\"). Only through `propose`.",
    level: "external",
    parameters: Type.Object({ event: Type.String({ description: "The event's id from calendar_list: of one that repeats, the time to take out, or the first one" }), onwards: Onwards }),
    describe: (world, params) => titleOf(world, params.event),
    execute: () => PROPOSE_ONLY,
    pin(world, params) {
      const row = ownEvent(world, params.event), onwards = !!params.onwards && !!row.recurring;
      return {
        op: "calendar.delete", input: { account: row.account, id: row.id, ...versionOf(world, row, onwards), ...(onwards ? { from: "onwards" } : {}) },
        preview: SAY[userLocale(world)].remove({ title: row.title, at: whenIn(row), onwards }),
      };
    },
  }),
  defineTool({
    name: "calendar_respond",
    label: "Answer invitation",
    description: "Accept, decline, or answer maybe to an invitation in the user's calendar (the organizer is told). Only through `propose`. The event is its id in brackets from calendar_list.",
    level: "external",
    parameters: Type.Object({ event: Type.String({ description: "The event's id from calendar_list" }), response: Type.Union(RESPONSES.map((response) => Type.Literal(response))) }),
    describe: (world, params) => titleOf(world, params.event),
    execute: () => PROPOSE_ONLY,
    async pin(world, params, reach) {
      const row = await eventNow(world, reach, params.event);
      if (!row.response || row.organizer_self === 1) throw new Refused("state", "This is not an invitation the user can answer.");
      if (!writableByAi(world, reach, row)) throw new Refused("no_permission", NO_WRITE);
      const locale = userLocale(world);
      const at = whenWas(row, locale);
      const input: RespondInput = { account: row.account, calendarId: row.calendar_id, eventId: eventIdOf(row), title: row.title, response: params.response, at };
      return { op: "calendar.respond", input, preview: SAY[locale].respond(input) };
    },
  }),
];

/** How an event repeats, for Google: its rule and the days it leaves out. */
export function rulesOf(when: When, repeat: Repeat): string[] {
  const timeZone = here(), walls = wallsIn(when, timeZone), first = dayOf(walls.starts), rule = ruleOf(repeat, first);
  const { on: _own, ...plain } = rule;
  return recurrence(repeat.on || repeat.every === "weekday" ? rule : plain, walls, timeZone, [...new Set(repeat.skip)].filter((day) => day >= first && isOn(rule, first, day)));
}
/** A repeating event for Google: with the home node's time zone, which it needs to repeat a timed event across a
 * daylight-saving change. */
function repeating(when: When, repeat: Repeat) {
  const timeZone = here(), time = googleTime(when);
  return {
    recurrence: rulesOf(when, repeat),
    ...("date" in when ? time : { start: { ...time.start, timeZone }, end: { ...time.end, timeZone } }),
  };
}

const googleTime = (when: When) => "date" in when
  ? { start: { date: when.date }, end: { date: addDays(when.endDate, 1) } }
  : { start: { dateTime: when.start }, end: { dateTime: when.end } };
/** For a change by hand, which may turn a timed event into whole days or back: the kind of time it no longer has is
 * taken away, since Google merges what a PATCH sends into what is there. */
const patchTime = (when: When) => "date" in when
  ? { start: { date: when.date, dateTime: null, timeZone: null }, end: { date: addDays(when.endDate, 1), dateTime: null, timeZone: null } }
  : { start: { dateTime: when.start, date: null }, end: { dateTime: when.end, date: null } };
export const sameTime = (event: Record<string, unknown>, when: When) => {
  const time = googleTime(when);
  const start = event.start as { date?: string; dateTime?: string } | undefined, end = event.end as typeof start;
  return "date" in when
    ? start?.date === time.start.date && end?.date === time.end.date
    : Date.parse(start?.dateTime ?? "") === Date.parse(when.start) && Date.parse(end?.dateTime ?? "") === Date.parse(when.end);
};
/** Only compare fields this edit would overwrite. Older queued edits have no baseline. */
function checkEdit(current: Record<string, unknown>, { changes, before }: EditInput): "done" | "conflict" | "retry" {
  // As the mirror keeps them: `before` was read from it, and Google may have a space too many or no title.
  const words = wordsOf(current as GoogleEvent);
  const matches = (key: keyof CalendarFields, fields: CalendarFields) => (key === "when" ? !!fields.when && sameTime(current, fields.when) : (words[key] ?? "") === fields[key]);
  const remaining = (Object.keys(changes) as (keyof CalendarFields)[]).filter((key) => !matches(key, changes));
  if (!remaining.length) return "done";
  return before && remaining.every((key) => matches(key, before)) ? "retry" : "conflict";
}
const reason = (body: Record<string, unknown>) => {
  const message = (body.error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" ? message.slice(0, 200) : "";
};

/** The event as Google answered a change with, written into the mirror at once: the page shows it without waiting
 * for the next read. An answer that is not a whole event (a test's, a 409) is left to that read. */
export function store(world: World, account: string, calendarId: string, body: Record<string, unknown>): void {
  const name = source(world, account)?.calendars.find((calendar) => calendar.id === calendarId)?.name;
  const row = name ? mapEvent(body as GoogleEvent, calendarId, name) : null;
  if (!row) return;
  world.tx((db) => {
    putEvent(db, account, row);
    colourSeries(world, account);
  });
}

async function deliverOne(world: World, session: GoogleSession, outbound: Outbound, signal?: AbortSignal): Promise<Delivered> {
  if (outbound.action === "add") {
    const input = outbound.payload as AddInput & { eventId: string };
    const answer = await session.send("POST", `${API}/calendars/${encodeURIComponent(input.calendarId)}/events?sendUpdates=none`, {
      id: input.eventId, summary: input.title, ...(input.repeat ? repeating(input.when, input.repeat) : googleTime(input.when)),
      ...(input.location ? { location: input.location } : {}), ...(input.notes ? { description: input.notes } : {}),
    }, { signal });
    if (answer.status === 409) return { state: "done", result: { id: input.eventId, already: true } };
    if (answer.status < 300) {
      store(world, input.account, input.calendarId, answer.body);
      return { state: "done", result: { id: answer.body.id, link: answer.body.htmlLink } };
    }
    return unsent(answer);
  }
  const given = outbound.payload as EditInput | DeleteInput;
  if (madeUnsure(world, given.account, `${given.calendarId}:${given.eventId}`)) return { state: "failed", error: UNSURE };
  const input = { ...given, eventId: idAtGoogle(world, given.account, `${given.calendarId}:${given.eventId}`).slice(given.calendarId.length + 1) };
  const url = `${API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}`;
  if (outbound.action === "delete") {
    // Gone already (deleted in Google, or by an earlier try of this) is what was asked for.
    const answer = await session.send("DELETE", `${url}?sendUpdates=${(input as DeleteInput).notify ? "all" : "none"}`, undefined, { signal });
    if (answer.status < 300 || answer.status === 404 || answer.status === 410) {
      world.db.prepare("DELETE FROM calendar_events WHERE account = ? AND id = ?").run(input.account, `${input.calendarId}:${input.eventId}`);
      return { state: "done" };
    }
    return unsent(answer);
  }
  if (outbound.action === "edit") {
    const edit = input as EditInput;
    const { notify, changes } = edit;
    const patch = (etag: string) => session.send("PATCH", `${url}?sendUpdates=${notify ? "all" : "none"}`, {
      ...(changes.title !== undefined ? { summary: changes.title } : {}), ...(changes.location !== undefined ? { location: changes.location } : {}),
      ...(changes.notes !== undefined ? { description: changes.notes } : {}), ...(changes.when ? patchTime(changes.when) : {}),
    }, { signal, headers: { "If-Match": etag } });
    let answer = outbound.attempts === 1 && edit.etag ? await patch(edit.etag) : null;
    if (!answer || answer.status === 412) {
      const current = await readCalendar(session, url, signal);
      if (current.status === "cancelled") return { state: "failed", error: "The event is no longer in the calendar" };
      const decision = checkEdit(current, edit);
      if (decision === "done") {
        store(world, input.account, input.calendarId, current);
        return { state: "done" };
      }
      if (decision === "conflict" || typeof current.etag !== "string" || !current.etag) {
        return { state: "failed", error: "The event changed in Google since it was edited" };
      }
      answer = await patch(current.etag);
      if (answer.status === 412) return { state: "unclear", error: "The event changed during the edit" };
    }
    if (answer.status < 300) {
      store(world, input.account, input.calendarId, answer.body);
      return { state: "done" };
    }
    if (answer.status === 404 || answer.status === 410) return { state: "failed", error: "The event is no longer in the calendar" };
    return unsent(answer);
  }
  return { state: "failed", error: `No such change by hand: ${outbound.action}` };
}

/** Google did not make the change. Every calendar change is safe to deliver again (its own id, or the state it sets),
 * so what may have happened, or was only put off (408, 429), is tried again in a later pass. */
function unsent(answer: { status: number; body: Record<string, unknown> }): Delivered {
  return deliveryState(answer.status, true) === "unclear"
    ? { state: "unclear", error: `Google answered ${answer.status}` }
    : { state: "failed", error: `Google refused (${answer.status}) ${reason(answer.body)}`.trim() };
}

/** Delivers a change the user made by hand to Google; what Zirma's AI proposed goes another way (ai-write.ts). A session that cannot be had is thrown
 * on: the queue reads that as it does for every module. */
export async function deliverCalendar(world: World, outbound: Outbound, services: ModuleServices, signal?: AbortSignal): Promise<Delivered> {
  const google = services.google;
  const account = (outbound.payload as { account: string }).account;
  if (!google?.accounts().find((candidate) => candidate.email === account)?.capabilities.includes("calWrite")) {
    return { state: "failed", error: SAY[localeOf(world.db)].noPermission };
  }
  return deliverOne(world, await google.session(account), outbound, signal);
}
