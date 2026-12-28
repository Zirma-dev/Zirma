/** Events as the iCalendar standard writes them (RFC 5545): how one repeats, which Google takes too, and Zirma's own
 * calendar as a file any other calendar reads in (docs/design/own-calendar.md §4.8). Pure: no database and no clock.
 */
import { aheadOf, dayOf, daysFrom, instantOf, isAllDay, plusDays, shifted, spanOf, type Rule, type Walls } from "./repeat.ts";

/** An event, or one piece of a repeating one, for the file. */
export interface FileEvent {
  id: string; title: string; walls: Walls; zone: string; rule: Rule | null; location: string | null; notes: string | null;
  /** The times that are not as the rule has them, by the rule's day: gone (`null`), or as they are instead. */
  changes: Array<{ day: string; now: { title: string; walls: Walls; location: string | null; notes: string | null } | null }>;
}

const MINUTE = 60_000, DAY = 86_400_000;
const basic = (text: string) => text.replace(/[-:]/g, "");
/** An instant in UTC, to the second. */
const utc = (instant: number) => `${basic(new Date(instant).toISOString()).slice(0, 15)}Z`;
/** A time or a day with what says how to read it: `;TZID=…:20270120T100000`, `;VALUE=DATE:20270120`. */
const timed = (walls: string[], zone: string) => walls[0].length === 10 ? `;VALUE=DATE:${walls.map(basic).join(",")}` : `;TZID=${zone}:${walls.map((wall) => `${basic(wall)}00`).join(",")}`;

/** How an event repeats whose first time is `walls`, leaving out the rule's days in `out`. A rule without its days
 * goes by the first time's own. */
export function recurrence(rule: Rule, walls: Walls, zone: string, out: readonly string[]): string[] {
  const allDay = isAllDay(walls);
  const parts = [
    `FREQ=${{ day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" }[rule.every]}`, ...(rule.interval ? [`INTERVAL=${rule.interval}`] : []), ...(rule.on ? [`BYDAY=${rule.on.join(",")}`] : []),
    // Whole days end on a date; timed ones at the end of that day where the event is, said in UTC as the standard wants.
    ...(rule.until ? [`UNTIL=${allDay ? basic(rule.until) : utc(instantOf(`${rule.until}T23:59`, zone) + 59_000)}`] : []),
  ];
  return [`RRULE:${parts.join(";")}`, ...(out.length ? [`EXDATE${timed(out.map((day) => day + walls.starts.slice(10)), zone)}`] : [])];
}

/** How far ahead the file says when the clocks change, for an event that goes on for good. Most calendars know the zone
 * by its name and do not read this at all. */
const YEARS_AHEAD = 10;

/** When the clock of a zone is put forward or back between two instants. */
function turnsOf(zone: string, from: number, to: number): Array<{ at: number; was: number; is: number }> {
  const turns: Array<{ at: number; was: number; is: number }> = [];
  let was = aheadOf(from, zone);
  for (let day = from; day < to; day += DAY) {
    const is = aheadOf(day + DAY, zone);
    if (is === was) continue;
    let [before, after] = [day, day + DAY];
    while (after - before > MINUTE) {
      const middle = Math.floor((before + after) / 2 / MINUTE) * MINUTE;
      if (aheadOf(middle, zone) === was) before = middle; else after = middle;
    }
    turns.push({ at: after, was, is });
    was = is;
  }
  return turns;
}

/** A zone as the standard has it told: each distance from UTC its clock has, and when it takes it. */
function zoneLines(zone: string, from: number, to: number): string[] {
  const turns = turnsOf(zone, from, to), first = turns[0]?.was ?? aheadOf(from, zone);
  const offset = (ms: number) => { const minutes = Math.abs(ms) / MINUTE; return `${ms < 0 ? "-" : "+"}${String(Math.floor(minutes / 60)).padStart(2, "0")}${String(minutes % 60).padStart(2, "0")}`; };
  const part = (kind: "STANDARD" | "DAYLIGHT", was: number, is: number, starts: string[]) =>
    [`BEGIN:${kind}`, `DTSTART:${starts[0]}`, ...(starts.length > 1 ? [`RDATE:${starts.slice(1).join(",")}`] : []), `TZOFFSETFROM:${offset(was)}`, `TZOFFSETTO:${offset(is)}`, `END:${kind}`];
  const kinds = new Map<string, typeof turns>();
  for (const turn of turns) kinds.set(`${turn.was} ${turn.is}`, [...(kinds.get(`${turn.was} ${turn.is}`) ?? []), turn]);
  return [
    "BEGIN:VTIMEZONE", `TZID:${zone}`,
    ...part(turns[0] && turns[0].is < first ? "DAYLIGHT" : "STANDARD", first, first, ["19700101T000000"]),
    // The moment it changes, by the clock as it still was.
    ...[...kinds.values()].flatMap((same) => part(same[0].is > same[0].was ? "DAYLIGHT" : "STANDARD", same[0].was, same[0].is, same.map((turn) => utc(turn.at + turn.was).slice(0, -1)))),
    "END:VTIMEZONE",
  ];
}

const text = (value: string) => value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
const bytes = new TextEncoder();
/** A line of at most 75 bytes, going on in the next ones, each begun with a space; a character is never cut in two. */
function folded(line: string): string {
  let out = "", length = 0;
  for (const character of line) {
    const size = bytes.encode(character).length;
    if (length + size > 75) { out += "\r\n "; length = 1; }
    out += character;
    length += size;
  }
  return out;
}

/** When it ends. One that a change of the clock would have end before it starts says how long it lasts instead. */
const ending = ({ starts, ends }: Walls, zone: string, lasts: number) => isAllDay({ starts, ends }) ? `DTEND${timed([plusDays(ends, 1)], zone)}`
  : ends > starts ? `DTEND${timed([ends], zone)}` : `DURATION:PT${lasts / MINUTE}M`;

/** The calendar as a file: every event with its rule, the times that are gone, and those that are different. */
export function fileOf(name: string, events: readonly FileEvent[], now: number): string {
  const zones = new Map<string, { from: number; to: number }>();
  const lines = events.flatMap((event) => {
    const { walls, zone, rule } = event, allDay = isAllDay(walls);
    if (!allDay) {
      const { start, end } = spanOf(walls, zone), known = zones.get(zone);
      const to = rule ? Math.min(rule.until ? instantOf(`${rule.until}T23:59`, zone) + DAY : Infinity, Math.max(start, now) + YEARS_AHEAD * 366 * DAY) : end;
      zones.set(zone, { from: Math.min(known?.from ?? Infinity, start - DAY), to: Math.max(known?.to ?? -Infinity, to) });
    }
    const one = (what: { title: string; walls: Walls; location: string | null; notes: string | null }, how: string[]) => {
      const span = isAllDay(what.walls) ? null : spanOf(what.walls, zone);
      return ["BEGIN:VEVENT", `UID:${event.id}@zirma`, `DTSTAMP:${utc(now)}`, ...how, `DTSTART${timed([what.walls.starts], zone)}`, ending(what.walls, zone, span ? span.end - span.start : 0),
        `SUMMARY:${text(what.title)}`, ...(what.location ? [`LOCATION:${text(what.location)}`] : []), ...(what.notes ? [`DESCRIPTION:${text(what.notes)}`] : []), "END:VEVENT"];
    };
    return [
      ...one(event, rule ? recurrence(rule, walls, zone, event.changes.filter((change) => !change.now).map((change) => change.day)) : []),
      ...event.changes.flatMap(({ day, now }) => (now ? one(now, [`RECURRENCE-ID${timed([shifted(walls, daysFrom(dayOf(walls.starts), day)).starts], zone)}`]) : [])),
    ];
  });
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zirma//Zirma//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${text(name)}`,
    ...[...zones].flatMap(([zone, { from, to }]) => zoneLines(zone, from, to)), ...lines, "END:VCALENDAR", "",
  ].map(folded).join("\r\n");
}
