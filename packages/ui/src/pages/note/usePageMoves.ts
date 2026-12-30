/** Pages this window has just made, renamed or moved: opened before the home node's page list has them, and there until a
 * list has come that would have them (position.ts). The order of the pages under one follows it in the notes
 * themselves (follow.ts). */
import { useRef } from "react";
import { useClient } from "../../client.tsx";
import { has, type Position } from "../../position.ts";

export interface PageMoves {
  /** Whether the page was made, renamed or moved here, and the page list is from before that: it counts as there, so it
   * opens at once instead of Recent (or the "gone" banner) flashing first. */
  isKnown(id: string): boolean;
  /** Opens a page this window has just made or moved. */
  openNew(id: string): void;
  /** Opens the page `from` became (moved or renamed, by this window, a yes to a proposal or a tidying). */
  openMoved(from: string, to: string): void;
}

export function usePageMoves({ go, cursor }: {
  go(page: string, item?: string): void;
  /** How far the home node's log was when the page list was read. */
  cursor: number | undefined;
}): PageMoves {
  const { position } = useClient();
  const known = useRef(new Map<string, Position>());
  const openNew = (id: string) => {
    known.current.set(id, position.now());
    go("note.list", id);
  };
  return {
    isKnown: (id) => { const made = known.current.get(id); return !!made && !has(cursor, made); },
    openNew,
    openMoved: (_from, to) => openNew(to),
  };
}
