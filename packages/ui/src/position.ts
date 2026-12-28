/** Whether the home node's lists have something yet, told by its log instead of by the clock.
 *
 * What is done on this device shows at once, and the lists from the home node follow. Until they do, a page just made is
 * in none of them, and looks like one that is gone. The home node's answer says how far its log was when it was done, and
 * every state says how far the log was when it was read (`cursor`): once a state has come that far, its lists have it,
 * however long that took, and what they say then is so. */

/** How long something done at a home node that does not say its position counts as not listed yet: one from before
 * answers had a `cursor`. */
const OLD_NODE_MS = 5000;

/** A moment in the home node's log: everything this device knew to have happened by then. */
export interface Position {
  /** Null when the home node did not say. */
  readonly seq: number | null;
  /** When it was told, by this device's clock. */
  readonly at: number;
}

export interface Positions {
  /** How far the log was, by an answer to something done here (undefined when it does not say) or by an event. */
  told(seq: number | undefined): void;
  /** The furthest it was told. */
  now(): Position;
}

/** One home node's, kept by its client (api.ts). The clock is handed in for the tests. */
export function positions(clock: () => number = Date.now): Positions {
  let last: Position = { seq: 0, at: 0 };
  return {
    told(seq) {
      if (seq === undefined) last = { seq: null, at: clock() };
      else if (last.seq === null || seq > last.seq) last = { seq, at: clock() };
    },
    now: () => last,
  };
}

/** Whether a state read when the log was at `cursor` has everything that had happened by `position`. No state yet: no. */
export function has(cursor: number | undefined, position: Position, clock: () => number = Date.now): boolean {
  if (cursor === undefined) return false;
  return position.seq === null ? clock() - position.at >= OLD_NODE_MS : cursor >= position.seq;
}
