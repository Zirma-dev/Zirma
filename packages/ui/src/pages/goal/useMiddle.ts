/** The middle of an open goal in the page (docs/design/desk.md §17.4): what is out, as middle.ts has it, stored on this
 * device and said in the address. A change is drawn at once and the address made to follow; an address come from elsewhere
 * is followed by the middle. What is no longer in the notes leaves it, but never a page whose words may not be saved. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NotePage } from "@zirma/module-notes/types";
import type { GoalSummary } from "@zirma/module-goals/types";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { itemAddress, pageAt, snapshotOf, type GoalPlace } from "../../modules.ts";
import { has } from "../../position.ts";
import { useTell } from "../../shell/Tell.tsx";
import type { PageBar } from "../../shell/page.ts";
import { heldEdits } from "../note/heldEdits.ts";
import { pageMoves } from "../note/pageMoves.ts";
import { asMain } from "./benchBook.ts";
import { isKnown, know, type NotesShared } from "./shared.ts";
import { arrived, back, everyItem, forward, namedOf, storeMiddle, movedTo, nowAt, placesMoved, readMiddle, remembered, rememberedTo, stillThere, webItem, type MiddleState } from "./middle.ts";
import { useGoalWorld } from "./world.ts";

const PAGE = "goal.home";

export type Change = (state: MiddleState) => MiddleState;

export interface Middle {
  state: MiddleState;
  /** What the address names; null on the overview. */
  named: string | null;
  /** A change to what is out. `step`: the view it replaces is kept for ‹ (not for what the notes did by themselves). */
  apply(change: Change, step?: boolean): void;
  /** The same for an address that names no one item: whatever comes of it, the address says it from then on. */
  arrive(change: Change): void;
  /** What is out as of now, a change made a moment ago included: for what comes later than the press that asked for it. */
  now(): MiddleState;
  /** Whether a page is in the notes, or was made or renamed here and the list is from before that. */
  there(page: string): boolean;
  /** A page moved or renamed, with the pages under it: what is out follows it, and what ‹ › go back to. */
  moved(from: string, to: string): void;
  /** Each sheet's way to save its words now. */
  holds: Map<number, () => Promise<boolean>>;
  flush(): Promise<boolean>;
  /** Goes elsewhere, once every sheet has its words saved. */
  leave(then: () => void): void;
}

/** The middle with the conversation that is the main thread by now said to be that, wherever it was named by its id. */
const withThread = (state: MiddleState, thread: string | null): MiddleState =>
  everyItem(state).reduce((next, one) => { const main = asMain(thread)(one); return main === one ? next : movedTo(next, one, main); }, state);
/** The address of what is in use. */
const addressOf = (goal: GoalSummary, state: MiddleState) => { const used = namedOf(state); return used === null ? goal.id : itemAddress(goal, used); };

export function useMiddle({ goal, thread, where, pages, covers, shared, bar, go }: {
  goal: GoalSummary;
  /** The conversation its main thread is by now; null until it is known, or while there is none. */
  thread: string | null;
  where: GoalPlace;
  pages: readonly NotePage[] | undefined; covers: ReadonlySet<string>; shared: NotesShared;
  bar: PageBar | null;
  go(page: string, item?: string): void;
}): Middle {
  const tell = useTell(), { position } = useClient(), world = useGoalWorld(), { cursor } = world;
  const written = (where.web && webItem(where.web)) ?? where.chat ?? pageAt(goal, where), named = written && asMain(thread)(written);
  // An address of a workbench, or of what was open last, names no one item: Inside lays it out, and the address then
  // says what is in use.
  const pending = where.open && (written === null || !!where.benchId);
  const [state, setState] = useState<MiddleState>(() => {
    const stored = readMiddle(goal.id, goal.folder);
    return pending ? stored : arrived(stored, named);
  });
  const [had, setHad] = useState({ named, folder: goal.folder });
  if (had.folder !== goal.folder || (!pending && had.named !== named)) {
    // The goal renamed: its folder has another name, and every page in it.
    setHad({ named, folder: goal.folder });
    setState((before) => { const was = withThread(movedTo(before, had.folder, goal.folder), thread); return pending ? was : remembered(was, arrived(was, named)); });
  }
  const latest = useRef({ state, named });
  latest.current = { state, named };
  // An answer to where a question went comes after it was sent: by then the user may have left.
  const left = useRef(false);
  useEffect(() => { left.current = false; return () => { left.current = true; }; }, []);
  useEffect(() => storeMiddle(goal.id, state, goal.folder), [goal.id, goal.folder, state]);

  const apply = useCallback((change: Change, step = true) => {
    if (left.current) return;
    const was = latest.current, changed = change(was.state), next = step ? remembered(was.state, changed) : changed;
    if (next === was.state) return;
    latest.current = { ...was, state: next };
    setState(next);
    if (namedOf(next) !== was.named) go(PAGE, addressOf(goal, next));
  }, [go, goal]);
  const arrive = useCallback((change: Change) => {
    if (left.current) return;
    apply(change);
    go(PAGE, addressOf(goal, latest.current.state));
  }, [apply, go, goal]);
  useEffect(() => apply((was) => withThread(was, thread), false), [thread, apply]);
  useEffect(() => { if (!pending && written !== named && named) go(PAGE, itemAddress(goal, named)); }, [pending, written, named, goal, go]);

  // The app's ‹ › go back through what the middle showed, then on to the page before.
  const stepBack = state.past.length > 0, stepOn = state.ahead.length > 0;
  useEffect(() => {
    if (!bar) return;
    bar.steps({ back: stepBack ? () => apply(back) : undefined, forward: stepOn ? () => apply(forward) : undefined });
    return () => bar.steps(null);
  }, [bar, stepBack, stepOn, apply]);

  // What is no longer in the notes leaves the middle. A sheet stays: it may hold words not saved yet, and says itself what
  // happened to its page. Only the sheets this opened with (as it was left, or as the address named) are let go when their
  // page is not there, and only by a list read after this opened: a page moved just before is named by the address before
  // any list has it. Not one with words held in this window: it opens to say what can be done with them.
  // The goal is read apart from the lists, so a folder just renamed may have its old name in one of the two: its pages are
  // there by either.
  const folderListed = snapshotOf(world, "goal")?.goals.find((one) => one.id === goal.id)?.folder ?? goal.folder;
  const listed = useMemo(() => {
    const ids = (pages ?? []).filter((one) => !covers.has(one.id)).map((one) => one.id);
    return new Set(folderListed === goal.folder ? ids : [...ids, ...ids.map(nowAt(folderListed, goal.folder))]);
  }, [pages, covers, folderListed, goal.folder]);
  const there = useCallback((page: string) => listed.has(page) || isKnown(shared, page, cursor), [listed, shared, cursor]);
  const unsure = useRef<Set<number> | null>(null);
  unsure.current ??= new Set([state.left, state.right].flatMap((one) => (one && !(goal.library && heldEdits.page(goal.library, one.page)) ? [one.key] : [])));
  const [opened] = useState(() => position.now());
  const sure = has(cursor, opened);
  useEffect(() => {
    if (!pages) return;
    const waiting = unsure.current!;
    apply((was) => {
      for (const one of [was.left, was.right]) if (one && listed.has(one.page)) waiting.delete(one.key);
      return stillThere(was, there, (one) => !waiting.has(one.key) || !sure);
    }, false);
  }, [pages, listed, there, sure, apply]);

  const folder = useRef(goal.folder);
  useEffect(() => { if (folder.current !== goal.folder) placesMoved(goal.id, folder.current, goal.folder); folder.current = goal.folder; }, [goal.id, goal.folder]);

  const [holds] = useState(() => new Map<number, () => Promise<boolean>>());
  const flush = useCallback(() => Promise.all([...holds.values()].map((save) => save())).then((saved) => saved.every(Boolean)), [holds]);
  const asked = useRef(0);
  const leave = useCallback((then: () => void) => {
    const ticket = ++asked.current;
    flush().then((saved) => {
      if (left.current || ticket !== asked.current) return;
      if (saved) then(); else tell.say({ text: t("desks.draft") });
    }, (error: unknown) => tell.failed(error));
  }, [flush, tell]);
  const moved = useCallback((from: string, to: string) => {
    // The home node's lists follow a moment later: until then the old name is not taken for a page that is gone, nor the
    // new one for a page that is not there.
    know(shared, to);
    if (from === to) return;
    placesMoved(goal.id, from, to);
    for (const one of everyItem(latest.current.state)) if (one === from || one.startsWith(`${from}/`)) { know(shared, one); know(shared, to + one.slice(from.length)); }
    apply((was) => movedTo(was, from, to), false);
  }, [apply, goal.id, shared]);
  // Renamed or moved elsewhere, or with the goal's folder: what the middle remembers goes with it, before a list without
  // the old name has it forgotten.
  useEffect(() => pageMoves.onMove(({ from, to }) => {
    placesMoved(goal.id, from, to);
    const next = rememberedTo(latest.current.state, from, to);
    if (next === latest.current.state) return;
    for (const one of everyItem(next)) if (one === to || one.startsWith(`${to}/`)) know(shared, one);
    apply(() => next, false);
  }), [apply, goal.id, shared]);
  const now = useCallback(() => latest.current.state, []);
  return { state, named, apply, arrive, now, there, moved, holds, flush, leave };
}
