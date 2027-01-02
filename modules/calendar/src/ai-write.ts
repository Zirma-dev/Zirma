/** Delivering what Zirma's AI proposed and the user accepted: an event to add, one to move, an invitation to answer. Like
 * everything else of an AI's in the user's Google Calendar it goes through Google's server for one, with the access
 * the user gave Zirma's AI (docs/design/google-mcp.md §2). What the user does by hand on the page goes by write.ts.
 *
 * Two things that server does not do are made up for here. It takes no id for a new event nor any mark of ours, so the
 * same one sent twice is two, and one it made without our hearing cannot be told from another like it: after a try whose
 * ending is not known, the calendar is looked at before another is made, and where that leaves it open the user is asked
 * to look (`lookFor`). And it changes an event whatever became of it, so the event is read first, and left alone when it
 * is no longer as the user saw it.
 *
 * Before a change others hear of, Google asks the user itself. That reaches them as it is (ServiceAsks); Zirma never
 * answers for them.
 */
import { aiMay, deliveryState, localeOf, OUTBOUND_MAX_ATTEMPTS, ServiceAsks, ServiceError, type Delivered, type GoogleAiSession, type ModuleServices, type Outbound, type World } from "@zirma/module-kit";
import { eventIn, eventsIn } from "./ai.ts";
import { addDays } from "./google.ts";
import { here } from "./own.ts";
import { wallsIn } from "./repeat.ts";
import type { CalendarWhen } from "./types.ts";
import { SAY } from "./words.ts";
import { rulesOf, sameTime, store, type MoveInput, type NewEvent, type RespondInput } from "./write.ts";

/** A time as the server takes it: by the clock of `zone`; whole days end on the day after the last. */
function timesIn(when: CalendarWhen, zone: string): Record<string, unknown> {
  if ("date" in when) return { startTime: `${when.date}T00:00:00`, endTime: `${addDays(when.endDate, 1)}T00:00:00`, allDay: true };
  const { starts, ends } = wallsIn(when, zone);
  return { startTime: `${starts}:00`, endTime: `${ends}:00`, timeZone: zone };
}

/** How far Google's clock and this one may be apart. */
const CLOCKS_MS = 5 * 60_000;

/** What the calendar says of an event whose making was not confirmed. `none`: nothing there can be it, so it was not
 * made. One of the same name at the same time that is older than the change itself is another one. Anything else like it
 * may be ours or one somebody put there since, and nothing in it says which: its id is never taken for ours, since what
 * the user takes back later goes by that id (and of one time of a repeating event it would be the whole series). */
async function lookFor(session: GoogleAiSession, { createdAt, payload }: Outbound): Promise<"none" | "maybe"> {
  const { calendarId, title, when } = payload as NewEvent;
  const day = "date" in when ? when.date : wallsIn(when, here()).starts.slice(0, 10);
  const older = (created: string | undefined) => Date.parse(created ?? "") < Date.parse(createdAt) - CLOCKS_MS;
  const like = (await eventsIn(session, calendarId, day, day)).some((event) => event.summary?.trim() === title.trim() && event.status !== "cancelled" && sameTime({ ...event }, when) && !older(event.created));
  return like ? "maybe" : "none";
}

/** It may or may not have been made, and trying again would not tell. */
const notSure = (error: string): Delivered => ({ state: "unknown", error: error.slice(0, 300) });
/** Google's own no: this try did nothing, and another would get the same answer. */
const refused = (error: unknown): boolean => error instanceof ServiceError && (error.code === "reconnect" || (error.status !== undefined && deliveryState(error.status, true) === "failed"));
/** Nor did one it puts off, or first asks the user about. */
const didNothing = (error: unknown): boolean => refused(error) || error instanceof ServiceAsks || (error instanceof ServiceError && error.status === 429);

/** `making.open`: the event may have been made without our hearing, by an earlier try or by this one. */
async function add(world: World, session: GoogleAiSession, outbound: Outbound, making: { open: boolean }): Promise<Delivered> {
  const input = outbound.payload as NewEvent, { account, calendarId, when } = input;
  if (making.open && await lookFor(session, outbound) === "maybe") return notSure("Google did not say whether it made this event, and the calendar has one like it");
  making.open = false;
  const made = await session.call("create_event", {
    calendarId, summary: input.title, ...timesIn(when, here()), notificationLevel: "NONE", ...(input.repeat ? { recurrenceData: rulesOf(when, input.repeat) } : {}),
    ...(input.location ? { location: input.location } : {}), ...(input.notes ? { description: input.notes } : {}),
  }, outbound).catch((error: unknown) => { making.open = !didNothing(error); throw error; });
  // It answered, so the event is most likely there, and there is no id to go by.
  if (typeof made.id !== "string") return notSure("Google returned an incomplete response");
  // Of one that repeats the answer is the whole of it, not its times: the next read has those.
  if (!input.repeat) store(world, account, calendarId, made);
  return { state: "done", result: { id: made.id, link: made.htmlLink } };
}

async function change(world: World, session: GoogleAiSession, outbound: Outbound): Promise<Delivered> {
  const input = outbound.payload as MoveInput | RespondInput, { account, calendarId, eventId } = input;
  const current = await eventIn(session, calendarId, eventId);
  if (current.status === "cancelled") return { state: "failed", error: "The event is no longer in the calendar" };
  const done = (event: Record<string, unknown>): Delivered => { store(world, account, calendarId, event); return { state: "done" }; };
  if ("response" in input) {
    const self = (current.attendees as Array<{ self?: boolean; responseStatus?: string }> | undefined)?.find((attendee) => attendee.self);
    if (!self) return { state: "failed", error: "The user is not a guest of this event" };
    if (self.responseStatus === input.response) return done(current);
    return done(await session.call("respond_to_event", { calendarId, eventId, responseStatus: input.response, notificationLevel: "ALL" }, outbound));
  }
  if (sameTime(current, input.when)) return done(current);
  if (!input.before || !sameTime(current, input.before)) return { state: "failed", error: "The event changed in Google since this was proposed" };
  const zone = (current.start as { timeZone?: string } | undefined)?.timeZone ?? here();
  return done(await session.call("update_event", { calendarId, eventId, ...timesIn(input.when, zone), notificationLevel: input.notify ? "ALL" : "NONE" }, outbound));
}

/** Whether a change is the AI's: from a proposal, or of a kind only a proposal makes. */
export const byAi = (outbound: Outbound): boolean => outbound.proposalId !== null || outbound.action === "move" || outbound.action === "respond";

export async function deliverByAi(world: World, outbound: Outbound, services: ModuleServices, signal?: AbortSignal): Promise<Delivered> {
  const { account } = outbound.payload as { account: string };
  const making = { open: outbound.action === "add" && outbound.attempts > 1 };
  const failed = (error: string): Delivered => (making.open ? notSure(error) : { state: "failed", error: error.slice(0, 300) });
  if (!services.googleAi || !aiMay(services, account, "calWrite")) return failed(SAY[localeOf(world.db)].noAiPermission);
  try {
    return await services.googleAi.open(account, "calendar", (session) => (outbound.action === "add" ? add(world, session, outbound, making) : change(world, session, outbound)), signal);
  } catch (error) {
    if (refused(error)) return failed((error as ServiceError).code === "reconnect" ? (error as Error).message : `Google refused: ${(error as Error).message}`);
    if (making.open && outbound.attempts >= OUTBOUND_MAX_ATTEMPTS) return notSure(error instanceof Error ? error.message : String(error));
    throw error;
  }
}
