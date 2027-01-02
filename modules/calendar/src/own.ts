/** The calendar Zirma keeps itself (its design is docs/design/own-calendar.md at the tag archive/2026-12-28). Here it
 * is the source of truth: an event is one row of `calendar_own`, and what is different about one of its times a row of
 * `calendar_own_changes`. What everything else reads (the page, the todos, the reminders, a run) is the mirror, as for
 * Google's: the times these rows make in the mirror's days are written there in the same transaction as each change.
 *
 * "This and later" ends an event at the time before and goes on as another; the pieces share their `root`, the first
 * one's id, so it is still one repeating event to whoever keeps up with it. What is past is never changed by it.
 *
 * Every change goes through `carryOut`, which records what was there before, so it can be undone (`undoOwn`).
 */
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { acceptingProposal, eventsAbout, forgetEvents, latestEventSeq, localDate, newId, recordDomainEvent, Refused, withDefaultActor, type Work, type World, type Written } from "@zirma/module-kit";
import { newEventId, type EventRow } from "./google.ts";
import { fileOf } from "./ics.ts";
import { colourSeries, mirrorRow, mirrorWindow, OWN_NAME, putEvent, type MirrorRow } from "./mirror.ts";
import { dayOf, daysBetween, daysFrom, dayTrouble, isAllDay, isOn, nextDay, onAnotherDay, plusDays, ruleOf, shifted, spanOf, wallsIn, weekdayOf, whenOf, type Asked, type Rule, type Walls, type Weekday } from "./repeat.ts";
import { OWN, type CalendarWhen } from "./types.ts";
import type { CalendarWriter, EditInput, From, Taken } from "./write.ts";

/** An event, or one piece of a repeating one, as it is kept. `starts` and `ends` are its first time's. */
interface OwnEvent extends Walls {
  id: string; calendar_id: string; root: string; title: string; all_day: number; zone: string;
  repeat: string | null; location: string | null; notes: string | null; created_at: string;
}
/** What is different about the time a repeating event has on `day`: null is as the event has it. */
interface OwnChange {
  event_id: string; day: string; cancelled: number;
  title: string | null; starts: string | null; ends: string | null; location: string | null; notes: string | null;
}
type Kept = OwnEvent | OwnChange;

const EVENT = ["id", "calendar_id", "root", "title", "all_day", "starts", "ends", "zone", "repeat", "location", "notes", "created_at"] as const;
const CHANGE = ["event_id", "day", "cancelled", "title", "starts", "ends", "location", "notes"] as const;

/** The zone this Mac's clock is in. */
export const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const ruleIn = (event: OwnEvent): Rule | null => (event.repeat ? JSON.parse(event.repeat) as Rule : null);
const sameWalls = (a: Walls, b: Walls) => a.starts === b.starts && a.ends === b.ends;

function putOwn(db: DatabaseSync, event: OwnEvent, now: string): void {
  // Not REPLACE: that takes the old row out first, and its changes with it.
  db.prepare(`INSERT INTO calendar_own (${EVENT.join(", ")}, updated_at) VALUES (${EVENT.map(() => "?").join(", ")}, ?)
    ON CONFLICT(id) DO UPDATE SET ${EVENT.slice(1).map((name) => `${name} = excluded.${name}`).join(", ")}, updated_at = excluded.updated_at`)
    .run(...EVENT.map((name) => event[name]), now);
}
const dropOwn = (db: DatabaseSync, id: string) => db.prepare("DELETE FROM calendar_own WHERE id = ?").run(id);
const dropChange = (db: DatabaseSync, event: string, day: string) => db.prepare("DELETE FROM calendar_own_changes WHERE event_id = ? AND day = ?").run(event, day);
/** Keeps what is different about one time; nothing, once nothing is. */
function putChange(db: DatabaseSync, change: OwnChange): void {
  if (!change.cancelled && CHANGE.slice(3).every((name) => change[name] === null)) dropChange(db, change.event_id, change.day);
  else db.prepare(`INSERT OR REPLACE INTO calendar_own_changes (${CHANGE.join(", ")}) VALUES (${CHANGE.map(() => "?").join(", ")})`).run(...CHANGE.map((name) => change[name]));
}

const piecesOf = (db: DatabaseSync, root: string) => db.prepare(`SELECT ${EVENT.join(", ")} FROM calendar_own WHERE root = ? ORDER BY starts, id`).all(root) as unknown as OwnEvent[];
const changesOf = (db: DatabaseSync, id: string) => db.prepare(`SELECT ${CHANGE.join(", ")} FROM calendar_own_changes WHERE event_id = ? ORDER BY day`).all(id) as unknown as OwnChange[];
/** All that is kept of an event: its pieces, then what is different about their times. */
function keptOf(db: DatabaseSync, root: string): Kept[] {
  const pieces = piecesOf(db, root);
  return [...pieces, ...pieces.flatMap((piece) => changesOf(db, piece.id))];
}

/** One time of an event as the mirror holds it. `day` is the rule's, which it keeps when that time is moved. */
function timeOf(event: OwnEvent, day: string | null, change?: OwnChange): EventRow {
  const base = day ? shifted(event, daysFrom(dayOf(event.starts), day)) : event;
  const walls: Walls = { starts: change?.starts ?? base.starts, ends: change?.ends ?? base.ends };
  const title = change?.title ?? event.title, location = (change?.location ?? event.location) || null, notes = (change?.notes ?? event.notes) || null;
  const allDay = isAllDay(walls);
  const span = allDay ? null : spanOf(walls, event.zone);
  return {
    id: `${OWN}:${event.id}${day ? `_${day}` : ""}`, calendarId: OWN, calendar: OWN_NAME, title, allDay,
    startDate: span ? localDate(span.start) : walls.starts,
    // One that ends at midnight belongs to the day it ran on, as Google's do.
    endDate: span ? localDate(span.end - 1) : walls.ends,
    startAt: span?.start ?? null, endAt: span?.end ?? null, location, notes,
    link: null, meeting: null, organizer: null, response: null, attendees: 0, organizerSelf: true,
    // Its version, as Google's is Google's: a move proposed for an event that has changed since is refused.
    etag: digest([title, walls, event.zone, location, notes]),
    recurring: event.repeat ? `${OWN}:${event.root}` : null,
  };
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);

/** The times of an event that touch the days from `from` to `to`, on this Mac's calendar. */
function timesOf(db: DatabaseSync, event: OwnEvent, from: string, to: string): EventRow[] {
  const touches = (time: EventRow) => time.endDate >= from && time.startDate <= to;
  const rule = ruleIn(event);
  if (!rule) return [timeOf(event, null)].filter(touches);
  const changes = new Map(changesOf(db, event.id).map((change) => [change.day, change]));
  const first = dayOf(event.starts), length = daysFrom(first, dayOf(event.ends));
  // A day more on either side: the event's zone may be a day ahead of this Mac's, or behind it. A time that was
  // moved is looked at wherever it was.
  const days = new Set([...daysBetween(rule, first, plusDays(from, -length - 1), plusDays(to, 1)), ...changes.keys()]);
  return [...days].filter((day) => !changes.get(day)?.cancelled).map((day) => timeOf(event, day, changes.get(day))).filter(touches);
}

/** The events that touch the days from `from` to `to`, worked out: for days the mirror does not hold. */
export function ownBetween(db: DatabaseSync, from: string, to: string): MirrorRow[] {
  const pieces = db.prepare(`SELECT ${EVENT.join(", ")} FROM calendar_own`).all() as unknown as OwnEvent[];
  return pieces.flatMap((piece) => timesOf(db, piece, from, to)).map((time) => mirrorRow(OWN, time));
}
/** One event by the id it has in the mirror, whether or not its day is there. */
export function ownRow(db: DatabaseSync, id: string): MirrorRow | null {
  const found = id.startsWith(`${OWN}:`) ? lookUp(db, id.slice(OWN.length + 1)) : null;
  return found && mirrorRow(OWN, timeOf(found.event, found.day, found.change));
}

/** The whole calendar as a file for another one to read in, times that are past and pieces that have ended too. */
export function ownFile(world: World): string {
  const events = world.db.prepare(`SELECT ${EVENT.join(", ")} FROM calendar_own ORDER BY starts, id`).all() as unknown as OwnEvent[];
  return fileOf(OWN_NAME, events.map((event) => {
    const first = dayOf(event.starts);
    return {
      id: event.id, title: event.title, walls: event, zone: event.zone, rule: ruleIn(event), location: event.location, notes: event.notes,
      changes: changesOf(world.db, event.id).map((change) => {
        const { starts, ends } = shifted(event, daysFrom(first, change.day));
        return { day: change.day, now: change.cancelled ? null : { title: change.title ?? event.title, walls: { starts: change.starts ?? starts, ends: change.ends ?? ends },
          location: change.location ?? event.location, notes: change.notes ?? event.notes } };
      }),
    };
  }), world.now());
}

function mirrorOwn(db: DatabaseSync, root: string, now: number): void {
  const { from, to } = mirrorWindow(localDate(now));
  db.prepare("DELETE FROM calendar_events WHERE account = ? AND (recurring = ? OR id = ?)").run(OWN, `${OWN}:${root}`, `${OWN}:${root}`);
  for (const piece of piecesOf(db, root)) for (const time of timesOf(db, piece, from, to)) putEvent(db, OWN, time);
}

/** Gives each name a colour, those of events far ahead too: they are seen in their month. */
function colourOwn(world: World): void {
  const titles = world.db.prepare("SELECT title FROM calendar_own UNION SELECT title FROM calendar_own_changes WHERE title IS NOT NULL").all();
  colourSeries(world, OWN, titles.map((row) => row.title as string));
}

/** What each world's mirror of this calendar was last made for: the month it begins in, and this Mac's zone. */
const madeFor = new WeakMap<World, string>();
/** Makes the whole of it again when the month or the zone is another one (and once after a start), for the calendar's
 * pass every few minutes: nobody changes anything at the turn of a month. */
export function refreshOwn(world: World, now: number = world.now()): void {
  const basis = `${mirrorWindow(localDate(now)).from} ${here()}`;
  if (madeFor.get(world) === basis) return;
  withDefaultActor("system", () => world.tx((db) => {
    const mirrored = () => JSON.stringify(db.prepare("SELECT * FROM calendar_events WHERE account = ? ORDER BY id").all(OWN));
    const before = mirrored();
    db.prepare("DELETE FROM calendar_events WHERE account = ?").run(OWN);
    for (const { root } of db.prepare("SELECT DISTINCT root FROM calendar_own").all()) mirrorOwn(db, root as string, now);
    colourOwn(world);
    if (mirrored() !== before) recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${OWN}`, payload: { events: Number(db.prepare("SELECT count(*) AS n FROM calendar_events WHERE account = ?").get(OWN)!.n) } });
  }));
  madeFor.set(world, basis);
}

/** The most an event of the log says of what was there before: the core takes 16,000 characters, and one event's or
 * one time's notes are 4,000 at most, twice that when written as JSON. What needs more goes over several. */
const PART_CHARS = 12_000;
const subjectOf = (change: string) => `calendar-change:${change}`;
/** The name an event goes by outside this module (a todo made of it, core `mayTell`): the whole of it, whichever of its
 * times is meant. */
const nameOutside = (root: string) => `calendar:${OWN}:${OWN}:${root}`;
/** That name of an event as the page or a run has it; none for one of an account. */
export const ownRefs = (event: { account: string; id: string; recurring?: string | null }): string[] => (event.account === OWN ? [`calendar:${OWN}:${event.recurring ?? event.id}`] : []);
/** One change as the log keeps it: `was` to put back, `made` to take out again, and `after`, what the event then came
 * to, to see whether it is still so. */
interface Recorded { root: string; title: string; was: Kept[]; made: string[]; after: string }

/** Carries out one change to one event, records it with what was there before, and brings the mirror up to date.
 * What the user accepted in one proposal is one change, however many events it adds. */
function carryOut(world: World, { root, what, title }: { root: string; what: "added" | "changed" | "removed" | "undone"; title: string }, act: (db: DatabaseSync, now: string) => void): Taken {
  return world.tx((db) => {
    const now = world.now(), at = new Date(now).toISOString();
    const before = keptOf(db, root);
    act(db, at);
    const after = keptOf(db, root);
    const [was, made] = [missingFrom(after, before), missingFrom(before, after)];
    if (!was.length && !made.length) return { changed: false };
    const id = acceptingProposal() ?? newId(), known = new Set(before.map(nameOf));
    const parts: Kept[][] = [[]];
    for (const row of was) {
      if (parts.at(-1)!.length && JSON.stringify([...parts.at(-1)!, row]).length > PART_CHARS) parts.push([]);
      parts.at(-1)!.push(row);
    }
    const last = parts.pop()!;
    const record = (payload: Record<string, unknown>) => recordDomainEvent(world, { kind: "calendar.changed", subject: subjectOf(id), sameWords: true, ...(what === "removed" ? {} : { also: [nameOutside(root)] }), payload });
    for (const part of parts) record({ was: part });
    // A new piece goes with everything about its times: only what was added to one that stays is named besides.
    const pieces = new Set(made.filter((row) => !("day" in row) && !known.has(nameOf(row))).map(nameOf));
    const names = made.filter((row) => !known.has(nameOf(row)) && !("day" in row && pieces.has(row.event_id))).map(nameOf);
    record({ what, root, title, was: last, made: names, after: digest(after) } satisfies Recorded & { what: string });
    mirrorOwn(db, root, now);
    colourOwn(world);
    return { changed: true, undo: id };
  });
}
/** What one row is called: an event by its id, a time of it as in the mirror. */
const nameOf = (row: Kept) => ("day" in row ? `${row.event_id}_${row.day}` : row.id);
/** The rows of `all` that are not in `kept` just as they are. */
function missingFrom(kept: readonly Kept[], all: readonly Kept[]): Kept[] {
  const same = new Set(kept.map((row) => JSON.stringify(row)));
  return all.filter((row) => !same.has(JSON.stringify(row)));
}

/** Takes a change back: everything it did, newest first, or nothing when any of it has been changed since. */
export function undoOwn(world: World, id: string): void {
  world.tx(() => {
    const done: Recorded[] = [];
    let was: Kept[] = [];
    for (const { payload } of eventsAbout(world, { after: 0, subjects: [subjectOf(id)], limit: 500 })) {
      was.push(...payload.was as Kept[]);
      if (!payload.root) continue;
      done.push({ ...(payload as unknown as Recorded), was });
      was = [];
    }
    if (!done.length) throw new Refused("missing", "There is no such change to Zirma's calendar");
    for (const one of done.reverse()) {
      carryOut(world, { root: one.root, what: "undone", title: one.title }, (db, now) => {
        if (digest(keptOf(db, one.root)) !== one.after) throw new Refused("changed", "It was changed again since, so this can no longer be undone");
        for (const name of one.made) {
          const [event, day] = name.split("_");
          if (day) dropChange(db, event, day);
          else dropOwn(db, event);
        }
        for (const row of one.was) if ("day" in row) putChange(db, row); else putOwn(db, row, now);
      });
    }
  });
}

/** What some work did in this calendar that is still as it left it (module-kit `forget`): what was changed since is the
 * user's. By the name a todo made of the event has for it (`calendar:<account>:<event>`), so that goes with it. `changes`:
 * its changes to the event, oldest first. `added`: the event is of its making. */
interface Done { ref: string; title: string; root: string; changes: string[]; added: boolean }
function doneIn(world: World, { events }: Work): Done[] {
  const found = new Map<string, Done & { after: string }>();
  for (const { kind, subject, payload } of events) {
    const { root, after, what } = payload as unknown as Recorded & { what?: string };
    if (kind !== "calendar.changed" || !subject || !root) continue;
    const before = found.get(root);
    found.set(root, { ref: nameOutside(root), title: "", root, changes: [...before?.changes ?? [], subject], added: before?.added || what === "added", after });
  }
  return [...found.values()].flatMap(({ after, ...one }) => { const now = keptOf(world.db, one.root); return now.length && digest(now) === after ? [{ ...one, title: piecesOf(world.db, one.root)[0].title }] : []; });
}
export const wroteOwn = (world: World, work: Work): Written[] => doneIn(world, work).map(({ ref, title }) => ({ ref, title }));
export function takeOwn(world: World, work: Work, refs: ReadonlySet<string>): void {
  world.tx((db) => {
    const done = doneIn(world, work), since = latestEventSeq(world);
    // What was agreed to at once is taken back at once: not when one of its events is kept.
    const held = new Set(done.filter(({ ref }) => !refs.has(ref)).flatMap(({ changes }) => changes));
    const undone = new Set<string>();
    const going = done.filter(({ ref, root, added, changes }) => {
      if (!refs.has(ref) || !added && changes.some((change) => held.has(change))) return false;
      if (added) {
        for (const piece of piecesOf(db, root)) dropOwn(db, piece.id);
        mirrorOwn(db, root, world.now());
        return true;
      }
      try {
        world.tx(() => { for (const change of [...changes].reverse()) if (!undone.has(change)) { undoOwn(world, change.slice(subjectOf("").length)); undone.add(change); } });
        return true;
      } catch (error) {
        // Another event of the same proposal is the user's by now: it stays as it is, and so does this one.
        if (!(error instanceof Refused)) throw error;
        return false;
      }
    });
    // With what the log says of taking it back.
    const back = eventsAbout(world, { after: since, prefixes: [subjectOf("")], limit: 500 });
    forgetEvents(world, { subjects: going.flatMap(({ changes }) => changes), seqs: back.map((event) => event.seq) });
    if (going.length) recordDomainEvent(world, { kind: "calendar.synced", subject: `calendar:${OWN}`, payload: { forgotten: going.length } });
  });
}

/** An event, or one time of a repeating one, by the id it has in the mirror (without the calendar's). */
interface Found { event: OwnEvent; day: string | null; rule: Rule | null; change?: OwnChange }
type Repeating = Found & { day: string; rule: Rule };
const repeats = (found: Found): found is Repeating => !!found.rule;
const nameIn = ({ event, day }: Found) => (day ? `${event.id}_${day}` : event.id);
function find(db: DatabaseSync, name: string): Found {
  const found = lookUp(db, name);
  if (!found) throw new Refused("missing", "That event is gone");
  return found;
}
function lookUp(db: DatabaseSync, name: string): Found | null {
  const [id, day = null] = name.split("_");
  const named = db.prepare(`SELECT ${EVENT.join(", ")} FROM calendar_own WHERE id = ?`).get(id) as unknown as OwnEvent | undefined;
  if (!named || !!named.repeat !== !!day) return null;
  if (!day) return { event: named, day, rule: null };
  // A time that has come to be in a later piece still goes by the name it had: two steps of one proposal may each
  // change some times of one event.
  const event = [named, ...piecesOf(db, named.root)].find((piece) => day >= dayOf(piece.starts) && isOn(ruleIn(piece)!, dayOf(piece.starts), day));
  const change = event && changesOf(db, event.id).find((candidate) => candidate.day === day);
  return event && !change?.cancelled ? { event, day, rule: ruleIn(event)!, change } : null;
}
/** The version of an event, or of one time of it, by the id it has in the mirror; with `onwards`, of all there is of it
 * from that time on: its rule, and what is different about each time. Null when it is not there. */
export function ownVersion(db: DatabaseSync, id: string, onwards = false): string | null {
  const found = lookUp(db, id.slice(OWN.length + 1));
  if (!found) return null;
  const { event, day, change } = found, { etag } = timeOf(event, day, change);
  if (!onwards || !day) return etag;
  const rest = piecesOf(db, event.root).filter((piece) => piece.starts >= event.starts);
  return digest([etag, rest, rest.flatMap((piece) => changesOf(db, piece.id).filter((one) => one.day >= day))]);
}

const asKept = (event: string, day: string): OwnChange => ({ event_id: event, day, cancelled: 0, title: null, starts: null, ends: null, location: null, notes: null });
/** The days an event's rule has and it does not. */
const daysOut = (db: DatabaseSync, event: OwnEvent) => new Set(changesOf(db, event.id).filter((change) => change.cancelled).map((change) => change.day));
/** The last time an event has before `day`. */
function dayBefore(db: DatabaseSync, event: OwnEvent, rule: Rule, day: string): string | null {
  const first = dayOf(event.starts), out = daysOut(db, event);
  for (let before = plusDays(day, -1); before >= first; before = plusDays(before, -1)) if (isOn(rule, first, before) && !out.has(before)) return before;
  return null;
}
function hasTimes(db: DatabaseSync, event: OwnEvent, rule: Rule): boolean {
  const first = dayOf(event.starts), out = daysOut(db, event);
  let day = nextDay(rule, first, first);
  while (day && out.has(day)) day = nextDay(rule, first, plusDays(day, 1));
  return !!day;
}

/** The same clock and length, the first time on another day. */
const startingOn = (event: OwnEvent, day: string): OwnEvent => ({ ...event, ...shifted(event, daysFrom(dayOf(event.starts), day)) });
/** The clock and the length of `walls`, the first time still on its day. */
const withClock = (event: OwnEvent, walls: Walls, zone: string): OwnEvent => (
  { ...event, ...shifted(walls, daysFrom(dayOf(walls.starts), dayOf(event.starts))), all_day: isAllDay(walls) ? 1 : 0, zone });
type Fields = EditInput["changes"];
const withWords = (event: OwnEvent, { title, location, notes }: Fields): OwnEvent => ({
  ...event, ...(title !== undefined ? { title } : {}), ...(location !== undefined ? { location: location || null } : {}), ...(notes !== undefined ? { notes: notes || null } : {}),
});

/** Ends a repeating event at its last time before `from`, and answers the pieces it goes on in from there, in order:
 * the rest of this one (the event itself, when it has no time before), then those that came after it already. */
function cut(db: DatabaseSync, event: OwnEvent, rule: Rule, from: string, now: string): OwnEvent[] {
  const later = piecesOf(db, event.root).filter((piece) => piece.starts > event.starts);
  const first = nextDay(rule, dayOf(event.starts), from), before = dayBefore(db, event, rule, from);
  if (before) putOwn(db, { ...event, repeat: JSON.stringify({ ...rule, until: before }) }, now);
  const rest = first ? { ...startingOn(event, first), id: before ? newEventId() : event.id } : null;
  if (rest) putOwn(db, rest, now);
  for (const change of changesOf(db, event.id)) {
    if (before && change.day <= before) continue;
    dropChange(db, event.id, change.day);
    if (rest && change.day >= from) putChange(db, { ...change, event_id: rest.id });
  }
  return rest ? [rest, ...later] : later;
}

/** Of a week on several days, one can move to a day it is not on yet, in the week around it. */
export const dayRefusal = (trouble: "taken" | "far") => (trouble === "far"
  ? new Refused("invalid", "A time of an event on several days of the week moves within that week", { field: "day" })
  : new Refused("exists", "The event is on that day of the week already", { field: "day" }));

/** What putting one of its times at `when` says of the later ones: the hours they take, and the day those on the same
 * day of the week move to. */
function turnOf({ event, day, rule, change }: Repeating, when?: CalendarWhen) {
  const seen: Walls = change?.starts ? { starts: change.starts, ends: change.ends! } : startingOn(event, day);
  const zone = isAllDay(seen) ? here() : event.zone;
  const asked = when ? wallsIn(when, zone) : seen, at = dayOf(asked.starts);
  // Another day than it was seen on, and not just back to the rule's.
  const turns = at !== dayOf(seen.starts) && at !== day, trouble = turns ? dayTrouble(rule, day, at) : null;
  if (trouble) throw dayRefusal(trouble);
  return { zone, asked, clock: !sameWalls(asked, shifted(seen, daysFrom(dayOf(seen.starts), at))), turns, to: turns ? at : day };
}
/** What a repeating event would be from one of its times on, with that time put at `when`: what a proposal says of it.
 * Refused as the change itself would be; null for an event that does not repeat. */
export function ownOnwards(db: DatabaseSync, name: string, when?: CalendarWhen): { zone: string; clock: boolean; days?: { from: Weekday; to: Weekday }; asked: Asked; series: string } | null {
  const found = find(db, name);
  if (!repeats(found)) return null;
  const { event, day, rule } = found, { zone, asked, clock, turns, to } = turnOf(found, when);
  return {
    zone, clock, ...(turns && rule.every === "week" ? { days: { from: weekdayOf(day), to: weekdayOf(to) } } : {}), series: `${OWN}:${event.root}`,
    asked: { when: whenOf(asked, zone), repeat: { ...(turns ? onAnotherDay(rule, day, to)! : rule), skip: [...daysOut(db, event)] } },
  };
}

/** Changes one time of an event, or the event when it does not repeat. */
function editOne(db: DatabaseSync, { event, day, change }: Found, fields: Fields, now: string): void {
  const walls = fields.when && wallsIn(fields.when, event.zone);
  if (!day) {
    putOwn(db, { ...withWords(event, fields), ...(walls ? { ...walls, all_day: isAllDay(walls) ? 1 : 0 } : {}) }, now);
    return;
  }
  // Set back to what the event has, it follows the event again.
  const own = (name: "title" | "location" | "notes") => (fields[name] === undefined ? change?.[name] ?? null : fields[name] === (event[name] ?? "") ? null : fields[name]);
  putChange(db, { ...(change ?? asKept(event.id, day)), title: own("title"), location: own("location"), notes: own("notes"), ...(walls ? unlessSame(walls, startingOn(event, day)) : {}) });
}
const unlessSame = ({ starts, ends }: Walls, kept: Walls) => (sameWalls({ starts, ends }, kept) ? { starts: null, ends: null } : { starts, ends });

/** Changes a repeating event from one of its times on, and answers what that time is now called.
 *
 * What the user changed about that time changes for all of them, and nothing else: the clock; or the day, for those
 * on the same day of the week (of a class on Monday, Wednesday and Friday, the Wednesdays). A later time that was
 * changed or cancelled by itself stays so, unless the rule no longer has its day. */
function editOnwards(db: DatabaseSync, found: Repeating, fields: Fields, now: string): string {
  const { event, day, rule, change } = found, { zone, asked, clock, turns, to } = turnOf(found, fields.when);
  const earlier = piecesOf(db, event.root).filter((piece) => piece.starts < event.starts).at(-1);
  const before = dayBefore(db, event, rule, day) ?? (earlier ? ruleIn(earlier)!.until! : null);
  // Moved to before the time that comes before it, it cannot be the first of what goes on from here: it stays where
  // it is, moved by itself, and the ones after it follow.
  const alone = before !== null && to <= before;
  if (alone) editOne(db, found, fields, now);

  const rest = cut(db, event, rule, alone ? plusDays(day, 1) : day, now);
  const itself = alone ? null : rest[0];
  const changed = (piece: OwnEvent) => withWords(clock ? withClock(piece, asked, zone) : piece, fields);
  // The first day the next piece may be on. When one of several days a week moves on, the others are still on theirs.
  const several = (rule.on?.length ?? 0) > 1;
  let from = alone ? plusDays(day, 1) : several && to > day ? day : to;
  for (const piece of rest) {
    const kept = ruleIn(piece)!, turned = turns ? onAnotherDay(kept, day, to) : null;
    const next = { ...(turned ?? kept) };
    // The time in the user's hand is never past the end.
    if (piece === itself && next.until && to > next.until) next.until = to;
    const starts = dayOf(piece.starts);
    const start = turned || starts < from ? nextDay(next, turned ? to : starts, from) : starts;
    if (start) {
      putOwn(db, { ...startingOn(changed(piece), start), repeat: JSON.stringify(next) }, now);
      for (const one of changesOf(db, piece.id)) if (one.day < start || !isOn(next, start, one.day)) dropChange(db, piece.id, one.day);
      if (next.until) from = plusDays(next.until, 1);
    } else dropOwn(db, piece.id);
  }
  if (!itself) return nameIn(found);
  // What was different about this time still is, but for what was just said of all of them.
  const said = Object.fromEntries((["title", "location", "notes"] as const).filter((name) => fields[name] !== undefined).map((name) => [name, null]));
  if (turns) dropChange(db, itself.id, day);
  putChange(db, { ...(change ?? asKept(itself.id, to)), event_id: itself.id, day: to, ...unlessSame(asked, startingOn(changed(itself), to)), ...said });
  return `${itself.id}_${to}`;
}

/** Zirma's own calendar as one that takes changes: they are made here and now, nothing waits to be sent. */
export const ownWriter: CalendarWriter = {
  add(world, { eventId: id, title, when, location, notes, repeat }) {
    const zone = here(), walls = wallsIn(when, zone), first = dayOf(walls.starts), rule = repeat ? ruleOf(repeat, first) : null;
    return carryOut(world, { root: id, what: "added", title }, (db, now) => {
      // Accepted once already: it is there.
      if (piecesOf(db, id).length) return;
      const event: OwnEvent = {
        id, calendar_id: OWN, root: id, title, all_day: isAllDay(walls) ? 1 : 0, ...walls, zone,
        repeat: rule && JSON.stringify(rule), location: location || null, notes: notes || null, created_at: now,
      };
      putOwn(db, event, now);
      if (!rule) return;
      for (const day of new Set(repeat!.skip)) if (day >= first && isOn(rule, first, day)) putChange(db, { ...asKept(id, day), cancelled: 1 });
    });
  },
  move: (world, { eventId, when }) => world.tx((db) => edit(world, find(db, eventId), { when })),
  edit: (world, { eventId, changes }, from) => world.tx((db) => edit(world, find(db, eventId), changes, from)),
  remove: (world, { eventId }, from) => world.tx((db) => {
    const found = find(db, eventId), { event } = found;
    return carryOut(world, { root: event.root, what: "removed", title: event.title }, (_db, now) => {
      if (!repeats(found)) dropOwn(db, event.id);
      else if (from === "onwards") for (const piece of cut(db, event, found.rule, found.day, now)) dropOwn(db, piece.id);
      else {
        putChange(db, { ...asKept(event.id, found.day), cancelled: 1 });
        if (!hasTimes(db, event, found.rule)) dropOwn(db, event.id);
      }
    });
  }),
};
function edit(world: World, found: Found, fields: Fields, from?: From): Taken {
  let id = nameIn(found);
  const taken = carryOut(world, { root: found.event.root, what: "changed", title: found.event.title }, (db, now) => {
    if (from === "onwards" && repeats(found)) id = editOnwards(db, found, fields, now);
    else editOne(db, found, fields, now);
  });
  return { ...taken, id: `${OWN}:${id}` };
}
