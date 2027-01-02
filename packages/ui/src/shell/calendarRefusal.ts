/** A calendar refusal (module-kit `Refused`, as the ApiError it arrives as), in the calendar's own words where it has
 * some ("That event is gone"), else said by its reason like any other refusal (failure.ts). Anything else that was
 * thrown is handed back as it is. */
import type { CalendarFields } from "@zirma/module-calendar/types";
import { ApiError } from "../api.ts";
import { Explained } from "../failure.ts";
import { t, type Key } from "../i18n/index.ts";

function said(error: ApiError): Key | undefined {
  if (error.code === "missing") return "cal.err.gone";
  if (error.code === "no_permission") return error.detail?.organizer === false ? "cal.err.not_yours" : "cal.err.no_write";
  if (error.code === "invalid" && error.detail?.field === "when") return "cal.err.bad_time";
  if (error.code === "state" && error.detail?.unsure) return "cal.err.unsure";
  // One day of an event on several days a week, moved from some time on.
  if (error.detail?.field === "day") return error.code === "exists" ? "cal.err.day_taken" : "cal.err.same_week";
  return undefined;
}

export function calendarRefusal(error: unknown): unknown {
  const key = error instanceof ApiError ? said(error) : undefined;
  return key ? new Explained(t(key)) : error;
}

/** What the fields an edit would have written over are by now, when it was refused because someone else changed them. */
export const changedTo = (error: unknown): CalendarFields | null =>
  error instanceof ApiError && error.code === "changed" && error.detail?.now ? error.detail.now as CalendarFields : null;

/** Refused because the event is no longer there: for a deletion, that is done already. */
export const alreadyGone = (error: unknown): boolean => error instanceof ApiError && error.code === "missing";
