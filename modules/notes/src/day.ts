/** How the jots' days are told from other pages (docs/design/notes-jots.md §4): a page named by its date, in the one way
 * a date is written (`2026-12-30`), right under the jots' page. Read by the home node and by the interface. */

/** The page Zirma keeps the days under when the user has not chosen one. */
export const JOTS = "Jots";

/** A day there is, written `2026-12-30`. */
export function isDay(date: string): boolean {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return !!at && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date);
}

/** The page of a day, there yet or not. */
export const dayPage = (jots: string, date: string): string => `${jots}/${date}`;

/** The day a page is for, by its id; null for a page that is none of the jots' days. */
export function dayOf(jots: string | null, id: string): string | null {
  if (jots === null || !id.startsWith(`${jots}/`)) return null;
  const date = id.slice(jots.length + 1);
  return isDay(date) ? date : null;
}
