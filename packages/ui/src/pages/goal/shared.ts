/** What the parts of one open goal know together of its pages: the ones one of them made, touched, renamed or moved a
 * moment ago, which the page list from the home node may not have yet. A page made from the side opens in a sheet as one
 * made there would (its name selected, and not kept if left untouched: useNewPages.ts `Fresh`). */
import type { Fresh } from "../note/useNewPages.ts";

export interface NotesShared extends Fresh { known: Map<string, number> }
export const notesShared = (): NotesShared => ({ known: new Map(), made: new Set(), touched: new Set() });

/** How long a page made, renamed or moved here a moment ago counts as there while no list has it yet. */
const KNOWN_MS = 5000;
export const know = (shared: NotesShared, page: string) => { shared.known.set(page, Date.now()); };
export const isKnown = (shared: NotesShared, page: string) => Date.now() - (shared.known.get(page) ?? 0) < KNOWN_MS;
