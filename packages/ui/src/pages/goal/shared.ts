/** What the parts of one open goal know together of its pages: the ones one of them made, touched, renamed or moved,
 * which the page list from the home node may not have yet. A page made from the side opens in a sheet as one made there
 * would (its name selected, and not kept if left untouched: useNewPages.ts `Fresh`). */
import { has, type Position, type Positions } from "../../position.ts";
import type { Fresh } from "../note/useNewPages.ts";

export interface NotesShared extends Fresh {
  /** Each page, and how far the home node's log was when it was made, renamed or moved here. */
  known: Map<string, Position>;
  position: Pick<Positions, "now">;
}
export const notesShared = (position: Pick<Positions, "now">): NotesShared => ({ known: new Map(), position, made: new Set(), touched: new Set() });

export const know = (shared: NotesShared, page: string) => { shared.known.set(page, shared.position.now()); };
/** Items the user kept (in a workbench, at hand, for the goal): a page among them made here is not left untouched, and is
 * not discarded when it is left blank. */
export const kept = (shared: NotesShared, items: readonly string[]) => { for (const item of items) shared.touched.add(item); };
/** Whether a page made, renamed or moved here counts as there, whatever the page list says: until one has come that was
 * read after it (`cursor`: how far the log was when the list was read). */
export const isKnown = (shared: NotesShared, page: string, cursor: number | undefined) => { const at = shared.known.get(page); return !!at && !has(cursor, at); };
