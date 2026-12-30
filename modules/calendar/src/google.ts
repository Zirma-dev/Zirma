/** Reading Google Calendar: the anti-corruption layer between Google's events and the module's own. Google's rules stay
 * here: an all-day event's end date is exclusive, a timed one carries its own zone, cancelled ones are left out,
 * recurring ones come expanded. Adapted from Robin's extension/robin/google-calendar.ts.
 */
import { randomInt } from "node:crypto";
import { localDate, ServiceError, type GoogleSession } from "@zirma/module-kit";

const API = "https://www.googleapis.com/calendar/v3";
/** Far more pages than any calendar has: only so that a list that never ends cannot keep the module's pass for good. */
const MAX_PAGES = 100;

interface GoogleTime { date?: string; dateTime?: string }
export interface GoogleEvent {
  id?: string;
  etag?: string;
  status?: string;
  /** On one time of a repeating event: the id of the event that repeats. */
  recurringEventId?: string;
  summary?: string;
  location?: string;
  description?: string;
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
  organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
  start?: GoogleTime;
  end?: GoogleTime;
}

/** An event as the module stores it. */
export interface EventRow {
  id: string;
  calendarId: string;
  calendar: string;
  title: string;
  allDay: boolean;
  startDate: string;
  endDate: string;
  startAt: number | null;
  endAt: number | null;
  location: string | null;
  link: string | null;
  meeting: string | null;
  organizer: string | null;
  response: string | null;
  attendees: number;
  /** Google's version of the event: a move is refused if it changed since. */
  etag: string | null;
  /** The user organizes it (only then can it be moved for everyone). */
  organizerSelf: boolean;
  /** `<calendar id>:<id of the repeating event>` when this is one time of an event that repeats. */
  recurring: string | null;
  /** Its description, as Google holds it (which may be HTML). */
  notes: string | null;
}

/** Google's event ids are base32hex (0–9, a–v). Ours start with "isocline", the product's name when this was
 * written, so they are recognisable in Google too; ones made earlier start with "alfred" (the UI's Calendar.tsx knows
 * both). "zirma" cannot be a prefix: z is not base32hex. So "isocline" stays, like the stored actor "alfred". */
export function newEventId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuv";
  return `isocline${Array.from({ length: 20 }, () => alphabet[randomInt(32)]).join("")}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + days));
}

const https = (value: string | undefined) => (value && /^https:\/\//.test(value) ? value : null);
const RESPONSES = new Set(["accepted", "declined", "tentative", "needsAction"]);

/** An event's words as the mirror keeps them. The notes are whole, however long: what the user makes of them on the
 * calendar page is written back over all of them. */
export const wordsOf = (item: GoogleEvent): Pick<EventRow, "title" | "location" | "notes"> => ({
  title: item.summary?.trim().slice(0, 300) || "(no title)",
  location: item.location?.trim().slice(0, 300) || null,
  notes: item.description || null,
});

/** Null for what is not an event the user has: cancelled, or without a usable start. */
export function mapEvent(item: GoogleEvent, calendarId: string, calendar: string): EventRow | null {
  if (item.status === "cancelled" || !item.id) return null;
  const allDay = !!item.start?.date && !item.start?.dateTime;
  let startDate: string, endDate: string, startAt: number | null = null, endAt: number | null = null;
  if (allDay) {
    startDate = item.start!.date!;
    // Google's all-day end is the day after the last one.
    endDate = item.end?.date ? addDays(item.end.date, -1) : startDate;
  } else {
    startAt = Date.parse(item.start?.dateTime ?? "");
    if (Number.isNaN(startAt)) return null;
    const end = Date.parse(item.end?.dateTime ?? "");
    endAt = Number.isNaN(end) || end < startAt ? startAt : end;
    startDate = localDate(new Date(startAt));
    // An event that ends at midnight belongs to the day it ran on.
    endDate = localDate(new Date(Math.max(startAt, endAt - 1)));
  }
  if (endDate < startDate) endDate = startDate;
  const self = item.attendees?.find((attendee) => attendee.self)?.responseStatus;
  const meeting = https(item.hangoutLink) ?? https(item.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === "video")?.uri);
  const organizer = item.organizer?.self ? null : item.organizer?.displayName?.trim() || item.organizer?.email?.trim() || null;
  return {
    id: `${calendarId}:${item.id}`.slice(0, 300), calendarId, calendar,
    ...wordsOf(item),
    allDay, startDate, endDate, startAt, endAt,
    link: https(item.htmlLink), meeting, organizer: organizer?.slice(0, 200) ?? null,
    response: self && RESPONSES.has(self) ? self : null,
    attendees: item.attendees?.length ?? 0,
    etag: item.etag?.slice(0, 200) ?? null,
    organizerSelf: !!item.organizer?.self || (!item.organizer && !item.attendees?.length),
    recurring: item.recurringEventId ? `${calendarId}:${item.recurringEventId}`.slice(0, 300) : null,
  };
}

/** A read of Google Calendar, which says what it sends even when there is little of it (an empty list is still a list, with
 * its `kind`). So an answer with nothing in it says nothing: read as an empty calendar it would clear the mirror, and
 * as an event without words it would pass for a change that was never made. */
export async function readCalendar(session: Pick<GoogleSession, "get">, url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const body = await session.get(url, signal);
  if (!Object.keys(body).length) throw new ServiceError("unavailable", "Google Calendar sent an empty answer");
  return body;
}

/** A list of Google's, every page of it. What the mirror does not find in it is gone from the calendar, and a todo made
 * from it is put away: a list that could not be read to its end is a failed read, never a short list. */
async function readList<T>(session: Pick<GoogleSession, "get">, url: string, query: Record<string, string>, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await readCalendar(session, `${url}?${new URLSearchParams({ ...query, ...(pageToken ? { pageToken } : {}) })}`, signal);
    for (const item of (body.items as T[] | undefined) ?? []) items.push(item);
    pageToken = typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : undefined;
    if (!pageToken) return items;
  }
  throw new ServiceError("unavailable", "Google Calendar's list did not end");
}

/** One account's calendars the user shows in Google (primary first) and their events from `from` to `to` (local
 * dates, inclusive). */
export async function readAccount(
  session: Pick<GoogleSession, "get">, from: string, to: string, signal?: AbortSignal,
): Promise<{ calendars: Array<{ id: string; name: string; writable: boolean }>; events: EventRow[] }> {
  const list = await readList<{ id?: string; summary?: string; summaryOverride?: string; primary?: boolean; selected?: boolean; hidden?: boolean; accessRole?: string }>(
    session, `${API}/users/me/calendarList`, { minAccessRole: "reader", maxResults: "100" }, signal);
  const calendars = list
    .filter((item) => item.id && (item.primary || (item.selected && !item.hidden)))
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
    .map((item) => ({ id: item.id!, name: (item.summaryOverride || item.summary || item.id!).slice(0, 120), writable: item.accessRole === "owner" || item.accessRole === "writer" }));
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const window = {
    timeMin: new Date(fy, fm - 1, fd).toISOString(),
    timeMax: new Date(ty, tm - 1, td + 1).toISOString(),
    singleEvents: "true", orderBy: "startTime", maxResults: "250",
  };
  const events: EventRow[] = [];
  for (const calendar of calendars) {
    for (const item of await readList<GoogleEvent>(session, `${API}/calendars/${encodeURIComponent(calendar.id)}/events`, window, signal)) {
      const row = mapEvent(item, calendar.id, calendar.name);
      if (row) events.push(row);
    }
  }
  return { calendars, events };
}
