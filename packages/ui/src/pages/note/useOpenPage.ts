/** The page open in the notes: which one the address names, its words as the home node has them and as this window
 * holds them (docs/design/reads.md §3.3), its history, and the way from it to another page. Everything done to the
 * open page works with this. */
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { NotePage, NotesSnapshot, PageDetail } from "@zirma/module-notes/types";
import { query } from "../../reads.ts";
import { useRead } from "../../useRead.ts";
import { heldEdits } from "./heldEdits.ts";
import { usePageHistory, type PageHistory } from "./History.tsx";
import { isUnmade } from "./jots.ts";
import type { EditorHandle } from "./NoteEditor.tsx";
import { pageMoves } from "./pageMoves.ts";
import type { PageMoves } from "./usePageMoves.ts";
import type { SaveState } from "./usePageSave.ts";

/** What to bring into view in a page as it opens: some of its words, one of its headings, or its end, with the cursor
 * there to write on. */
export type Flash = { page: string; words: string | { heading: string } | { end: true } };

/** How the window turns to another page: it calls `go`, and can have the page drawn before it returns (flushSync). */
export type Turn = (go: () => void) => void;

const hearMoves = (heard: () => void) => pageMoves.onMove(heard);

export interface OpenPage {
  /** The open page, or null on Recent. */
  at: string | null;
  /** Its words and what is around them, once read. A page that was open stays here when it vanishes from the library. */
  detail: PageDetail | null;
  /** Counts the pages opened: each gets an editor of its own. A page that goes on under another id keeps the one it
   * has, and the user may be in the middle of a word in it. */
  opening: number;
  title: string;
  setTitle(title: string): void;
  save: SaveState;
  /** The editor says how saving goes. */
  onSave(next: SaveState): void;
  editor: RefObject<EditorHandle | null>;
  /** Why the page could not be read, while it has not been; and the way to read it again. */
  readFailed: unknown;
  readAgain(): Promise<boolean>;
  /** The open page is no longer in the list of pages (deleted or renamed elsewhere). */
  unlisted: boolean;
  /** The id the open page is in the list under now, when that is another than it was opened by: it, or a page it is
   * under, was renamed or moved elsewhere. */
  wentTo: string | null;
  /** The window goes with the open page to the id it has now: the same page and the same editor. */
  goWith(): void;
  /** The open page is still a page (it has pages under it), but its file is gone. */
  fileGone: boolean;
  /** Saves the editor's words now. False when they could not be saved, or the editor is no longer the same one: a blur
   * and the action that follows it may share one save, and only the same, saved editor is acted on. */
  saved(): Promise<boolean>;
  /** After something done here to the open page: settles once it is read again, its words taken in as any answer's
   * are. Another page is not read: it is read when it is opened. */
  reload(id: string): Promise<unknown>;
  history: PageHistory;
  /** The words to flash in the page being opened (from a source number on one of the assistant's pages, a link's
   * heading). */
  flash: Flash | null;
  /** Leaves the open page for another (null: Recent), its words saved first. With none to save the other is gone to
   * before this returns: drawn at once (`turn`), one opened to be written in has the cursor within the press that opened
   * it, and only then does an iPhone bring up its keyboard (notes-jots.md §6). */
  openPage(id: string | null, words?: Flash["words"], turn?: Turn): Promise<void>;
  /** What the page `id` says, `found` being what was read of it: the page left last is as this window saved it until a
   * read has come to that. */
  asLeft(id: string, found: PageDetail | undefined): PageDetail | undefined;
}

export function useOpenPage({ item, snapshot, pages, moves, go, tuck, unmade }: {
  /** The page the address names. */
  item: string | null;
  snapshot: NotesSnapshot | undefined;
  pages: readonly NotePage[];
  moves: PageMoves;
  go(page: string, item?: string): void;
  /** Folds the tree away again where it is a drawer: the page opened from it is to be seen. */
  tuck(): void;
  /** The sheet to open for an address with no page: a day of the jots not written in yet (jots.ts `unmadeDay`). */
  unmade?(id: string): PageDetail | null;
}): OpenPage {
  // A page that was open stays open when it vanishes from the library (deleted or renamed elsewhere): its words may
  // not be saved yet, and the page says what happened instead of dropping them. Closed with words not saved, it opens
  // again for as long as they are held (heldEdits.ts).
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const heldOf = (id: string) => (snapshot && !pages.some((page) => page.id === id) ? heldEdits.page(snapshot.library.id, id) : null);
  const sheetOf = (id: string) => (snapshot && !pages.some((page) => page.id === id) ? unmade?.(id) ?? null : null);
  const at = item && (pages.some((page) => page.id === item) || !snapshot || detail?.id === item || moves.isKnown(item) || heldOf(item) || sheetOf(item)) ? item : null;
  const [title, setTitle] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [flash, setFlash] = useState<Flash | null>(null);
  const editor = useRef<EditorHandle>(null);
  const history = usePageHistory(at);

  // The open page as the home node has it: read when it opens, and again whenever the notes change, so who mentions it
  // and what is suggested on it follow. Not read, the page says so where its words would be (errors.md §4.4). A day with
  // no page has nothing to read until its first words made one.
  const opened = useRead<PageDetail>(at && !sheetOf(at) ? query("note.page", { id: at }) : null);
  const here = !!(at && detail && detail.fp !== null);
  const unlisted = !!(here && snapshot && !pages.some((page) => page.id === at) && !moves.isKnown(at!));
  const fileGone = here && opened.data?.id === at && opened.data.fp === null;
  // In the list under the id this window heard it was given since it was read (pageMoves.ts), whether or not another
  // page has its old one by now.
  const went = useSyncExternalStore(hearMoves, () => (detail && detail.id === at ? pageMoves.now(detail).id : at));
  const wentTo = snapshot && went !== at && went !== null && (pages.some((page) => page.id === went) || sheetOf(went)) ? went : null;
  const goWith = () => {
    if (!detail) return;
    const now = pageMoves.now(detail);
    setDetail(now);
    if (now.title !== detail.title) setTitle(now.title);
    moves.openMoved(detail.id, now.id);
  };
  /** The open page is nowhere in the list, whatever its name (`created` goes with a page wherever it is moved). */
  const lost = !!(detail && snapshot) && !pages.some((page) => page.created === detail.created);
  const [opening, setOpening] = useState(0);
  // Another page is opened as the window is drawn with it, and not after: one whose words are here already (held in this
  // window, a day's blank sheet, or read for the page it was opened from) has its editor in the same drawing.
  const [drawnAt, setDrawnAt] = useState<string | null | undefined>(undefined);
  /** The page left last, when what it was left with had not been read back: `than` is the answer from before its last
   * save, and `list` the list then, in which a day written in for the first time is not. */
  const [left, setLeft] = useState<{ page: PageDetail; than: PageDetail | undefined; list: NotesSnapshot | undefined } | null>(null);
  const asLeft = (id: string, found: PageDetail | undefined) => (
    left?.page.id === id && (pages.some((page) => page.id === id) ? found === left.than : snapshot === left.list) ? left.page : found);
  // A page deleted a moment ago can still be in this window's list as it opens, and is then read in vain. Once the list
  // is without it, the words held of it are opened. A day opened by its address before the list has come is a sheet
  // once it has.
  const hereSince = !!(at && !detail && (heldOf(at) || sheetOf(at)));
  if (drawnAt !== at || hereSince) {
    setDrawnAt(at);
    // Not the page that was open, gone on under its new id (`goWith`).
    if (!at || detail?.id !== at) {
      const read = at ? asLeft(at, opened.data) : undefined;
      const here = at ? heldOf(at) ?? (read?.id === at ? read : null) ?? sheetOf(at) : null;
      if (at) setLeft(null);
      setDetail(here);
      if (here) setTitle(here.title);
      setOpening((n) => n + 1);
      setSave({ kind: "saved" });
    }
  }
  /** Saves of this window's that landed and have not been read past yet: an answer asked before one of them holds the
   * words as they were before it. */
  const writes = useRef(0);
  const writing = useRef(false);
  /** Counts up when every save here has been read past: an answer whose words were held back is taken in then. Not when
   * that read failed: the answer still here may be from before the save. */
  const [readPast, setReadPast] = useState(0);
  const onSave = (next: SaveState) => {
    setSave(next);
    if (next.kind === "saving") { writing.current = true; return; }
    if (!writing.current) return;
    writing.current = false;
    writes.current++;
    void opened.again().then((read) => { if (--writes.current === 0 && read) setReadPast((n) => n + 1); });
  };
  // What comes back is taken in: what is around the words every time; the words only when they are not the editor's,
  // the page still has a file (`fileGone` says so when not), nothing here waits to be saved, and no save of this
  // window's landed since the answer was asked.
  const take = useEffectEvent((found: PageDetail) => {
    const current = editor.current;
    if (!detail || detail.id !== found.id) { setDetail(found); setTitle(found.title); return; }
    // A day opened with no page has one: its first words here made it, or another device's did. Words waiting here go
    // to it first, and what is there is taken in once they have (`readPast`).
    const made = isUnmade(detail) && !isUnmade(found);
    if (made && (current?.dirty() || writes.current)) return;
    // Another page has this one's name now. This one is still in the list: it was renamed or moved, and the window goes
    // with it as soon as it hears so (`wentTo`). Gone, the other is opened in its place, unless words wait here.
    if (!made && detail.created !== found.created) {
      if (!lost || current?.dirty()) return;
      setDetail(found);
      setTitle(found.title);
      setOpening((n) => n + 1);
      return;
    }
    if (!current || current.id !== found.id || found.fp === current.fp()) { setDetail(found); return; }
    if (found.fp === null || current.dirty() || writes.current) { setDetail({ ...found, text: detail.text, fp: detail.fp, mtime: detail.mtime }); return; }
    current.follow(found.text, found.fp);
    setDetail(found);
  });
  useEffect(() => {
    const found = opened.data;
    if (at && found) take(found);
  }, [at, opened.data, readPast, lost]);

  const saved = async () => {
    const current = editor.current;
    return !current || (await current.flush() && editor.current?.id === current.id && !editor.current.dirty());
  };
  const openPage = async (id: string | null, words?: Flash["words"], turn: Turn = (go) => go()) => {
    if (editor.current?.dirty() && !await saved()) return;
    const current = editor.current;
    turn(() => {
      if (current && detail?.id === current.id && current.fp() !== (opened.data?.fp ?? null)) setLeft({ page: { ...detail, text: current.text(), fp: current.fp() }, than: opened.data, list: snapshot });
      setFlash(id && words ? { page: id, words } : null);
      tuck();
      history.close();
      if (id) go("note.list", id); else go("note.list");
    });
  };

  return {
    at, detail, opening, title, setTitle, save, onSave, editor, readFailed: opened.failed, readAgain: opened.again, unlisted, wentTo, goWith, fileGone, asLeft, saved,
    reload: (id) => (id === at ? opened.again() : Promise.resolve()),
    history, flash, openPage,
  };
}
