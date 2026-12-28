/** A page of the notes in the middle of an open goal (docs/design/desk.md §17.4), in the notes' own editor with everything
 * a page has (useNoteSheet.ts, NoteSheet.tsx). What is a goal's own is here: a link in it fills the middle, it opens where
 * it was read and written in this goal, and the two buttons of the middle stand in its row. A page of the folder is shown
 * as the folder's (its path starts there, a new page under it is made there); a page from outside it, as the notes show it. */
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { NotesSnapshot } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { TalksMenu } from "../../shell/TalksMenu.tsx";
import { useListed } from "../note/listed.ts";
import { SheetCards, SheetDoc, SheetHelp, SheetHistory, SheetTop, sheetWidth } from "../note/NoteSheet.tsx";
import { useOrdersHere } from "../note/order.ts";
import { useNewPages } from "../note/useNewPages.ts";
import { useNoteSheet, type Sheet as NoteSheet } from "../note/useNoteSheet.ts";
import { useOpenPage, type Flash } from "../note/useOpenPage.ts";
import type { PageMoves } from "../note/usePageMoves.ts";
import { LibraryMissing, type ForNotes } from "./folder.tsx";
import { halfOf, placeOn, setAside, storePlace, type Sheet } from "./middle.ts";
import { sheetFrame, type SheetPlace } from "./sheetFrame.ts";
import { isKnown, know, type NotesShared } from "./shared.ts";
import { useKeptPlace } from "./useKeptPlace.ts";
import type { Middle } from "./useMiddle.ts";
import { useGoalWorld } from "./world.ts";

/** An address without the to-do it may point at, and that to-do. */
export function atTodo(address: string): { page: string; todo: string | null } {
  const hash = address.indexOf("#");
  return hash === -1 ? { page: address, todo: null } : { page: address.slice(0, hash), todo: address.slice(hash + 1) };
}

/** A page's path from its goal's folder down: the pages above it in there, and the one it goes up to. */
export function within(folder: string, { crumbs, above }: Pick<NoteSheet, "crumbs" | "above">): Pick<NoteSheet, "crumbs" | "above"> {
  return { crumbs: crumbs.filter((one) => one.id?.startsWith(`${folder}/`)), above: above === folder ? null : above };
}

const NOTHING = () => undefined;

export function PageSheet({ goal, middle: { apply, moved, holds, now }, sheet: { key, page }, place, foot, start, end, address, notes: snapshot, covers, hiddenPages, shared, flash, go, follow, forNotes }: {
  goal: { id: string; name: string; folder: string };
  middle: Middle;
  sheet: Sheet;
  place: SheetPlace;
  /** In use: where the ask bar goes, at its foot. */
  foot?: (place: HTMLDivElement | null) => void;
  /** The middle's own buttons, in the page's row. */
  start?: ReactNode; end?: ReactNode;
  /** The page it shows, as the address names it when this is the one in use (it may point at a to-do on the page). */
  address: string;
  notes: NotesSnapshot | undefined; covers: ReadonlySet<string>; hiddenPages: ReadonlySet<string>; shared: NotesShared;
  /** The words a link pointed at, for the page it opens: brought into view once. */
  flash: Flash | null;
  go(page: string, address?: string): void;
  follow(page: string, words?: Flash["words"]): void;
  forNotes: ForNotes;
}) {
  const { active } = place, { page: item, todo } = atTodo(address);
  const inside = page.startsWith(`${goal.folder}/`);
  const pages = useMemo(() => snapshot?.pages ?? [], [snapshot?.pages]);
  const listed = useListed(pages, inside ? { covers, folder: goal.folder } : { covers, hidden: hiddenPages });
  const yours = useMemo(() => listed.shown.filter((one) => !one.zirma), [listed.shown]);
  /** What the page in this sheet asks for: another page of the notes fills the middle, but the page it became (renamed,
   * moved: `moved` said so) is here already; leaving its page (it was deleted, or its making taken back) puts the sheet
   * aside. */
  const goFrom = useCallback((view: string, to?: string) => {
    if (view !== "note.list") go(view, to);
    else if (to) { if (halfOf(now(), atTodo(to).page) === null) follow(atTodo(to).page); }
    else apply((was) => setAside(was, key));
  }, [go, follow, apply, now, key]);
  const { cursor } = useGoalWorld();
  const moves = useMemo<PageMoves>(() => ({
    isKnown: (id) => isKnown(shared, id, cursor),
    openNew: (id) => { know(shared, id); goFrom("note.list", id); },
    // It only follows its page: it shows that still, or by now another one the user went to, which an answer coming late
    // is no reason to leave.
    openMoved: moved,
  }), [shared, cursor, goFrom, moved]);
  // The conversations about a page, and the way to put an answer in it, are the one's in use.
  const pageLine = forNotes.line;
  const line = useMemo(() => (pageLine && !active ? { ...pageLine, talks: { ...pageLine.talks, list: [] }, offerPut: () => NOTHING } : pageLine), [pageLine, active]);
  const open = useOpenPage({ item, snapshot, pages, moves, go: goFrom, tuck: NOTHING });
  // The rows of the tree are the side's, which opens the way to what is in use by itself.
  const makes = useNewPages({ open, moves, runs: forNotes.runs, expand: NOTHING, folder: inside ? goal.folder : null, fresh: shared, recent: false });
  const noteSheet = useNoteSheet({ ...forNotes, line, snapshot, pages, listed, yours, open, moves, makes, go: goFrom, focus: todo, orders: useOrdersHere(), connect: null, expand: NOTHING, active });
  const { at, detail, editor } = open, { talks } = noteSheet;

  // Before a page is moved in the tree, and before the goal is left, each sheet's words are saved.
  const save = useRef(open.saved);
  save.current = open.saved;
  useEffect(() => { const flush = () => save.current(); holds.set(key, flush); return () => { if (holds.get(key) === flush) holds.delete(key); }; }, [holds, key]);

  // It opens where it was read and written in this goal, unless it was opened to show something.
  const scroller = useRef<HTMLDivElement>(null);
  const shown = detail && detail.id === at ? detail.id : null, lit = [flash, open.flash].find((one) => one && one.page === shown) ?? null;
  const keeper = useMemo(() => ({ read: (of: string) => placeOn(goal.id, of), keep: (of: string, where: Parameters<typeof storePlace>[2]) => storePlace(goal.id, of, where) }), [goal.id]);
  useKeptPlace({ keeper, page: shown, scroller, editor, active, elsewhere: !!todo || !!lit });

  const path = inside ? within(goal.folder, noteSheet) : noteSheet;
  // The middle has no Recent to go up to, and the side says what is beside a page. What it links to fills the middle.
  const drawn: NoteSheet = {
    ...noteSheet, crumbs: path.crumbs, above: path.above, backLabel: path.above ? noteSheet.backLabel : null, leaveLabel: t("common.close"),
    open: { ...open, flash: lit }, openLink: follow, previous: null, next: null, talks: null,
  };
  return (
    <div className="dk-sheet" {...sheetFrame(place)}>
      <section className="notes" aria-label={shown ? detail!.title : inside ? goal.name : t("page.notes")} data-scope={inside ? "" : undefined} data-part="sheet">
        {drawn.answer.card}
        <div className="nt-main" style={sheetWidth(drawn)}>
          <SheetTop sheet={drawn} lead={start} tools={<>
            {talks && <TalksMenu talks={talks} what={t("notes.talks")} className="nt-jump">{t("notes.talks.jump", { n: talks.list.length })}<Icon name="down" /></TalksMenu>}
            {end}
          </>} />
          <LibraryMissing notes={snapshot} />
          <div className="nt-scroll" ref={scroller}><SheetDoc sheet={drawn} /></div>
          <SheetHistory sheet={drawn} />
          <SheetHelp sheet={drawn} />
        </div>
        <SheetCards sheet={drawn} />
      </section>
      <div className="dk-ask" ref={foot} />
    </div>
  );
}
