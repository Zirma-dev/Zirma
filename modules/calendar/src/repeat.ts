/** How an event repeats, and when each of its times is (docs/design/own-calendar.md §4.3). Pure: no database and no
 * clock, so the home node and a page can both work it out.
 *
 * A day is `2027-01-20`. A time is what a clock on the wall shows, with the zone it hangs in (`2027-01-20T10:00`,
 * `America/New_York`), never an instant: a class at ten is at ten on both sides of a daylight-saving change.
 */
import type { CalendarWhen } from "./types.ts";

export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
/** Monday first, as RFC 5545 counts weeks unless told otherwise. */
export const WEEKDAYS: readonly Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** How a new event is asked to repeat. */
export interface Repeat {
  /** `weekday`: Monday to Friday. */
  every: "day" | "weekday" | "week" | "month" | "year";
  /** For `week`: on which days; the first time's own if left out. */
  on?: Weekday[];
  /** For `week`: every how many weeks. */
  interval?: number;
  /** The last day it may be on, inclusive; for good if left out. */
  until?: string;
  /** Days it leaves out (a holiday). */
  skip?: string[];
}

/** The rule an event is kept with: a week always says its days. Months and years go by the date of the first time. */
export interface Rule { every: "day" | "week" | "month" | "year"; on?: Weekday[]; interval?: number; until?: string }

/** When one time of an event is, by the clock of its zone; two days, the last one included, when it is all day. */
export interface Walls { starts: string; ends: string }

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** How far the next time can be: 29 February, over a century year that has none. */
const LONGEST_WAIT = 8 * 366;

const numberOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const dayAt = (number: number) => new Date(number * DAY_MS).toISOString().slice(0, 10);
export const plusDays = (day: string, days: number) => dayAt(numberOf(day) + days);
export const daysFrom = (from: string, to: string) => numberOf(to) - numberOf(from);
/** The day of a wall time, or of a day. */
export const dayOf = (wall: string) => wall.slice(0, 10);
export const isAllDay = (walls: Walls) => walls.starts.length === 10;

// Day 0 (1970-01-01) was a Thursday.
export const weekdayOf = (day: string): Weekday => WEEKDAYS[(((numberOf(day) + 3) % 7) + 7) % 7];
export const weekOf = (day: string) => Math.floor((numberOf(day) + 3) / 7);

/** The rule for what was asked, for an event whose first time is on `first`. */
export function ruleOf(repeat: Repeat, first: string): Rule {
  const until = repeat.until ? { until: repeat.until } : {};
  if (repeat.every !== "week" && repeat.every !== "weekday") return { every: repeat.every, ...until };
  const asked = repeat.every === "weekday" ? WEEKDAYS.slice(0, 5) : repeat.on?.length ? repeat.on : [weekdayOf(first)];
  return { every: "week", on: WEEKDAYS.filter((day) => asked.includes(day)), ...(repeat.interval && repeat.interval > 1 ? { interval: repeat.interval } : {}), ...until };
}

/** Whether the rule has a time on `day`, for an event with a time on `anchor` (which says the date of a month or a
 * year, and which weeks count when it is not every one). A month without that date has none. */
export function isOn(rule: Rule, anchor: string, day: string): boolean {
  if (rule.until && day > rule.until) return false;
  switch (rule.every) {
    case "day": return true;
    case "week": return rule.on!.includes(weekdayOf(day)) && (weekOf(day) - weekOf(anchor)) % (rule.interval ?? 1) === 0;
    case "month": return day.slice(8) === anchor.slice(8);
    case "year": return day.slice(5) === anchor.slice(5);
  }
}

/** The first day from `from` on that the rule has a time on, or null when it has ended. */
export function nextDay(rule: Rule, anchor: string, from: string): string | null {
  const last = numberOf(from) + Math.max(LONGEST_WAIT, 7 * (rule.interval ?? 1));
  for (let n = numberOf(from); n <= last; n++) {
    const day = dayAt(n);
    if (rule.until && day > rule.until) return null;
    if (isOn(rule, anchor, day)) return day;
  }
  return null;
}

/** The rule's days from `from` to `to`, both included, for an event whose first time is on `first`. */
export function daysBetween(rule: Rule, first: string, from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from > first ? from : first; day <= to; day = plusDays(day, 1)) if (isOn(rule, first, day)) days.push(day);
  return days;
}

/** The rule with one of its days on another; null when it does not have that day, so nothing of it moves. A week on
 * one day goes to the new one from whichever it had: it was the same class before. Months and years are dated by
 * their first time. */
export function onAnotherDay(rule: Rule, from: string, to: string): Rule | null {
  if (rule.every !== "week") return rule;
  const [was, is] = [weekdayOf(from), weekdayOf(to)];
  if (rule.on!.length === 1) return { ...rule, on: [is] };
  return rule.on!.includes(was) ? { ...rule, on: WEEKDAYS.filter((day) => day === is || (day !== was && rule.on!.includes(day))) } : null;
}
/** Why one of the days of a week on several cannot be another: it is on that one already (`taken`), or that one is
 * not in the week around it (`far`). */
export function dayTrouble(rule: Rule, from: string, to: string): "taken" | "far" | null {
  if (rule.every !== "week" || rule.on!.length === 1) return null;
  if (Math.abs(daysFrom(from, to)) > 6 || (rule.interval && weekOf(from) !== weekOf(to))) return "far";
  return rule.on!.includes(weekdayOf(to)) ? "taken" : null;
}

/** The same time of the clock, so many days later. */
export const shifted = (walls: Walls, days: number): Walls => ({
  starts: plusDays(dayOf(walls.starts), days) + walls.starts.slice(10), ends: plusDays(dayOf(walls.ends), days) + walls.ends.slice(10),
});

const clocks = new Map<string, Intl.DateTimeFormat>();
/** What a clock in `zone` shows at an instant, to the minute. */
export function wallAt(instant: number, zone: string): string {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    clocks.set(zone, clock);
  }
  const part = Object.fromEntries(clock.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${part.year.padStart(4, "0")}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

const asUtc = (wall: string) => Date.parse(`${wall}:00Z`);
/** How far the clock in `zone` is ahead of UTC at an instant, to the minute. */
export const aheadOf = (instant: number, zone: string) => asUtc(wallAt(instant, zone)) - Math.floor(instant / 60_000) * 60_000;
/** The instant a clock in `zone` shows `wall`. One the clock skips in spring is an hour later (2:30 is 3:30); of the
 * two in autumn it is the first. */
export function instantOf(wall: string, zone: string): number {
  const utc = asUtc(wall);
  // How far the clock is ahead of UTC on either side of a change that may fall on this day.
  const before = aheadOf(utc - DAY_MS, zone), after = aheadOf(utc + DAY_MS, zone);
  const fits = [utc - before, utc - after].filter((instant) => wallAt(instant, zone) === wall);
  return fits.length ? Math.min(...fits) : utc - before;
}

/** The instants an event with a time starts and ends. When a change of the clock would end it before it starts, it
 * lasts as long as its two times are apart. */
export function spanOf(walls: Walls, zone: string): { start: number; end: number } {
  const start = instantOf(walls.starts, zone), end = instantOf(walls.ends, zone);
  if (end > start) return { start, end };
  const apart = asUtc(walls.ends) - asUtc(walls.starts);
  return { start, end: start + (apart > 0 ? apart : apart + HOUR_MS) };
}

/** When an event is, by a clock in `zone`; and back. */
export const wallsIn = (when: CalendarWhen, zone: string): Walls => ("date" in when
  ? { starts: when.date, ends: when.endDate }
  : { starts: wallAt(Date.parse(when.start), zone), ends: wallAt(Date.parse(when.end), zone) });
export function whenOf(walls: Walls, zone: string): CalendarWhen {
  if (isAllDay(walls)) return { date: walls.starts, endDate: walls.ends };
  const { start, end } = spanOf(walls, zone);
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export const sameWhen = (a: CalendarWhen, b: CalendarWhen) => ("date" in a
  ? "date" in b && a.date === b.date && a.endDate === b.endDate
  : !("date" in b) && Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end));

/** A new event that repeats, as it is asked for: when its first time is, and how it goes on. */
export interface Asked { when: CalendarWhen; repeat: Repeat }

/** The same, with its first time one it has: "Monday, Wednesday and Friday" said for a Tuesday begins on the
 * Wednesday, or later when that is a holiday. Null when it would have none. */
export function beginning({ when, repeat }: Asked, zone: string): Asked | null {
  const walls = wallsIn(when, zone), asked = dayOf(walls.starts), rule = ruleOf(repeat, asked), out = new Set(repeat.skip);
  // The first week it can be in is the one that counts, when not every one does.
  const anchor = nextDay({ ...rule, interval: 1 }, asked, asked);
  let first = anchor;
  while (first && out.has(first)) first = nextDay(rule, anchor!, plusDays(first, 1));
  return first ? { when: whenOf(shifted(walls, daysFrom(asked, first)), zone), repeat } : null;
}

/** When each of its times is that touches the days from `from` to `to`, by the rule's own day of each. */
export function timesOf({ when, repeat }: Asked, zone: string, from: string, to: string): Array<{ day: string; when: CalendarWhen }> {
  const walls = wallsIn(when, zone), first = dayOf(walls.starts), out = new Set(repeat.skip);
  return daysBetween(ruleOf(repeat, first), first, plusDays(from, -daysFrom(first, dayOf(walls.ends))), to)
    .filter((day) => !out.has(day)).map((day) => ({ day, when: whenOf(shifted(walls, daysFrom(first, day)), zone) }));
}

/** The event with its time on `day` put down at `to`, for one that nobody has said yes to: the hour changes for every
 * time, the day only for those on the same day of the week (of Monday, Wednesday and Friday, the Wednesdays). Every
 * day stays every day. Or why it cannot. */
export function carried(asked: Asked, zone: string, day: string, to: CalendarWhen): Asked | "taken" | "far" {
  const walls = wallsIn(asked.when, zone), first = dayOf(walls.starts), put = wallsIn(to, zone), at = dayOf(put.starts);
  const rule = ruleOf(asked.repeat, first), onDay = (start: string) => whenOf(shifted(put, daysFrom(at, start)), zone);
  if (at === day || rule.every === "day") return { when: onDay(first), repeat: asked.repeat };
  const trouble = dayTrouble(rule, day, at);
  if (trouble) return trouble;
  const until = asked.repeat.until && at > asked.repeat.until ? { until: at } : {};
  const moved = plusDays(first, daysFrom(day, at));
  if (rule.every !== "week") return { when: onDay(moved), repeat: { ...asked.repeat, ...until } };
  const turned = { ...onAnotherDay(rule, day, at)!, ...until };
  // Its first time goes along when it is on that day of the week; else another of its days may be the first now.
  const start = nextDay(turned, first, weekdayOf(first) === weekdayOf(day) && moved < first ? moved : first)!;
  return { when: onDay(start), repeat: { ...asked.repeat, every: "week", on: turned.on, ...until } };
}
