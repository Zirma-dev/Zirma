/** What devices get from the calendar module (StateResponse.modules.calendar). */
export interface CalendarEvent {
  /** The Google version visible when an edit begins. */
  etag?: string;
  /** `<calendar id>:<event id>`, unique within an account. */
  id: string;
  account: string;
  calendarId: string;
  calendar: string;
  title: string;
  allDay: boolean;
  /** Local dates, inclusive: the days the event covers. */
  startDate: string;
  endDate: string;
  /** Instants (ISO), for events with a time. */
  start?: string;
  end?: string;
  location?: string;
  /** The event in Google Calendar, and its video call, if any. */
  link?: string;
  meeting?: string;
  organizer?: string;
  /** The user's own answer to an invitation. */
  response?: "accepted" | "declined" | "tentative" | "needsAction";
  attendees: number;
  /** Its colour slot (tokens.css `data-k`): its series' own in one of the user's calendars, else its calendar's. */
  k: string;
  /** Zirma may propose moving it: the user organizes it, in a calendar they may change. */
  editable: boolean;
  /** An invitation the user can answer. */
  invited: boolean;
  /** One time of an event that repeats: what names the repeating event, the same for all its times. (Not the
   * colour's "series", which is events of one title.) */
  recurring?: string;
}

/** The calendar Zirma keeps itself (own.ts): its account, and its id there. An account elsewhere is an address, so
 * none is called this. */
export const OWN = "zirma";

/** The most characters the notes of an event are typed with: one of Zirma's own or a new one anywhere, and one Google
 * has already, which holds about this many (it does not say so itself). */
export const NOTES_MAX = 4000, GOOGLE_NOTES_MAX = 8192;

/** Where events are kept: a connected account's calendars and how its last read went, or Zirma's own calendar. */
export interface CalendarSource {
  account: string;
  provider: "google" | "zirma";
  /** Whether it has a part in the user's days yet: an account does once it is connected, Zirma's own calendar once an
   * event is in it. */
  used: boolean;
  /** What the account is called: the name the user gave its mailbox in Settings, else one worked out from the
   * address (docs/design/mail-accounts.md §4.1). Absent from an older home node. */
  name?: string;
  /** Null until it was read; always for Zirma's own, which is not read from anywhere. */
  syncedAt: string | null;
  error: string | null;
  /** The account must be connected again in Settings. */
  reconnect: boolean;
  /** The user let Zirma change this account's calendar (Settings: Calendar: add and change). */
  canWrite: boolean;
  /** `varied`: one of the user's own, whose events are coloured series by series; the others are all `k`. */
  calendars: Array<{ id: string; name: string; k: string; writable: boolean; varied: boolean }>;
}

/** When an event is: a time span (instants) or whole days (local dates, the last one included). */
export type CalendarWhen = { start: string; end: string } | { date: string; endDate: string };

/** A change to the calendar that Google has not answered yet (typed in on the calendar page, or a proposal just
 * accepted). The page draws it already, marked as on its way; when Google answers it is an event like any other, or,
 * refused, it is gone and a notice says why. */
export interface CalendarPending {
  /** `<calendar id>:<event id>`: the event it changes, or the one it adds. */
  id: string;
  account: string;
  calendarId: string;
  added: boolean;
  /** What it sets; what is left out stays as it is. */
  title?: string;
  when?: CalendarWhen;
  location?: string;
  /** The colour it will have, when that is known before Google answers. */
  k?: string;
  /** It deletes the event: the page leaves it out already. */
  removed?: boolean;
  /** It waits for the user's answer to what Google asked first. */
  asking?: boolean;
}

/** What the user changes of an event by hand: only what is named is set. An edit refused as `changed` says in
 * `detail.now` what the fields it would have written over are by now. */
export interface CalendarFields { title?: string; when?: CalendarWhen; location?: string; notes?: string }

/** What a change the user made by hand answers. */
export interface CalendarWritten {
  /** `<calendar id>:<event id>`: the event it changed, or the one it made. (One time of an event of Zirma's own has
   * another id once it was changed from that time on.) */
  id: string;
  /** False when it already was as asked: nothing was written or sent. */
  changed: boolean;
  /** The outbound change it waits in until the calendar's own service has it. */
  queued?: string;
  /** What takes it back (`calendar.undo`), for a change to Zirma's own calendar. */
  undo?: string;
  /** The colour its title now has. */
  k?: string;
}

export interface CalendarSnapshot {
  /** The home node's local date. */
  today: string;
  /** The zone its clock is in ("America/New_York"), which what is proposed to repeat goes by. */
  zone: string;
  /** The days the mirror holds, inclusive: this month and the next, and a week on either side. Outside them nothing
   * is known. */
  from: string;
  to: string;
  /** Every event touching those days, by start. */
  events: CalendarEvent[];
  /** Changes on their way to Google, oldest first. */
  pending: CalendarPending[];
  /** The connected accounts, then Zirma's own calendar, which is always there. */
  sources: CalendarSource[];
}

/** The operations a device may ask of this module (POST /api/ops/<name>), as the module defines them. A test on the
 * home node checks this list against the module's own, so a device cannot name one that is not there. */
export const CALENDAR_OPS = ["calendar.add", "calendar.move", "calendar.respond", "calendar.retime", "calendar.create", "calendar.edit", "calendar.delete", "calendar.undo"] as const;
export type CalendarOp = (typeof CALENDAR_OPS)[number];
