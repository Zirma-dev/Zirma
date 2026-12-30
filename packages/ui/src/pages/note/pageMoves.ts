/** The pages renamed or moved while this window is open: in it, in another window, on another device, by Zirma. A
 * page's id is its path, so a page gets another one whenever a page above it does. The home node tells of each move in
 * its events, in order and with none left out after a drop, so what this window holds by a page's id follows it from
 * here: the page that is open (useOpenPage.ts) and words not saved when their page closed (heldEdits.ts).
 * A page read is the one that had its id at the event it was read at (`PageDetail.seen`), and only later moves are its
 * own: after a drop the window may read what is there now before it hears how that came about, and by then another page
 * may have the name. A save says both, and the home node finds the page by them (history.ts `pathSince`). */
import { movedPath, moveOf, type Move } from "@zirma/module-notes/moves";
import type { PageDetail } from "@zirma/module-notes/types";
import type { CoreEvent } from "@zirma/protocol";

export class PageMoves {
  private readonly listeners = new Set<(move: Move) => void>();
  /** Every move heard, oldest first. */
  private readonly moves: Array<{ seq: number; move: Move }> = [];

  /** An event as it arrives (App.tsx). */
  heard(event: Pick<CoreEvent, "seq" | "kind" | "payload">): void {
    const move = moveOf(event);
    if (!move) return;
    this.moves.push({ seq: event.seq, move });
    for (const listener of [...this.listeners]) listener(move);
  }

  /** The page as it was read, under the id it has by now: the same object when it has not moved since. */
  now(page: PageDetail): PageDetail {
    let { id, seen } = page;
    for (const { seq, move } of this.moves) {
      if (seq <= seen) continue;
      const to = movedPath(id, move);
      if (to !== null) [id, seen] = [to, seq];
    }
    return id === page.id ? page : { ...movedPage(page, id), seen };
  }

  /** `listener` is told of each move as it is heard. */
  onMove(listener: (move: Move) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}

/** The moves this window hears of. */
export const pageMoves = new PageMoves();

/** A page as it was read, under another id. */
function movedPage(page: PageDetail, id: string): PageDetail {
  const at = id.lastIndexOf("/");
  return id === page.id ? page : { ...page, id, title: id.slice(at + 1), parent: at === -1 ? null : id.slice(0, at) };
}
