/** Holds what a day says while there is a way to it on the page (docs/design/notes-jots.md §6): opened from here, it is
 * drawn with its words at once, and the cursor is in them within the press. */
import { dayPage } from "@zirma/module-notes/day";
import type { NotePage, PageDetail } from "@zirma/module-notes/types";
import { query } from "../../reads.ts";
import { useRead } from "../../useRead.ts";

/** The day's page in the list and its words; neither for a day with no page, which opens as a blank sheet. */
export function useDayHeld(pages: readonly NotePage[], under: string, date: string): { page: NotePage | null; words: PageDetail | undefined } {
  const id = dayPage(under, date), page = pages.find((one) => one.id === id && one.file) ?? null;
  return { page, words: useRead<PageDetail>(page ? query("note.page", { id }) : null).data };
}
