/** A goal's folder in the notes' own parts (docs/design/desk.md §17.1): its pages as the notes' tree has them, and the
 * frame around the open goal. Its side (Inside.tsx) and a phone (PhoneFolder.tsx) are both made of these. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { NotePage, NotesSnapshot } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { holdCard } from "../../shell/inUse.ts";
import { useConnect } from "../note/Connect.tsx";
import { useListed } from "../note/listed.ts";
import { pagesAbove, proposedPages } from "../note/notesModel.ts";
import type { SideConnect, TreeDrag } from "../note/NoteTree.tsx";
import { useNoteOps } from "../note/ops.ts";
import { PageOrdersContext, type OrdersHere } from "../note/order.ts";
import { useLevelOrders } from "../note/useLevelOrders.ts";
import type { useNoteSheet } from "../note/useNoteSheet.ts";
import { useTreeDrag } from "../note/useTreeDrag.ts";
import "../../shell/side-tree.css";

/** What a page of the notes is drawn with besides the notes themselves (page.tsx hands it down). */
export type ForNotes = Pick<Parameters<typeof useNoteSheet>[0], "todos" | "savedLinks" | "runs" | "receipts" | "proposals" | "line" | "conversations">;

const NO_PAGES: NotePage[] = [];

/** The pages of a goal's folder, and what is done with them in its tree. */
export function useFolderPages({ notes: snapshot, folder, covers, line, proposals, used, at, open, carry, onOpen }: {
  notes: NotesSnapshot | undefined;
  folder: string;
  /** The pages of it that are not listed. */
  covers: ReadonlySet<string>;
  line: ForNotes["line"]; proposals: ForNotes["proposals"];
  /** The page in use: the way to it is open in the tree. */
  used: string | null;
  /** The page Connect is asked on: the only one there is to see, on a phone. */
  at: string | null;
  open: Parameters<typeof useTreeDrag>[0]["open"];
  carry?: TreeDrag["carry"];
  onOpen(page: string): void;
}) {
  const { notes, tell, op } = useNoteOps();
  const pages = snapshot?.pages ?? NO_PAGES;
  const listed = useListed(pages, { covers, folder });
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const expand = (page: string) => setUnfolded((was) => new Set(was).add(page));
  const toggle = (page: string) => setUnfolded((was) => { const next = new Set(was); if (!next.delete(page)) next.add(page); return next; });
  useEffect(() => { if (used) setUnfolded((was) => new Set([...was, ...pagesAbove(used)])); }, [used]);
  // A dot on each page with a change of Zirma's waiting, as in the notes.
  const suggestions = snapshot?.suggestions;
  const marked = useMemo(() => new Set([...(suggestions ?? []).map((one) => one.page), ...proposedPages(proposals ?? [])]), [suggestions, proposals]);
  const orders = useLevelOrders(snapshot?.orders, (row) => op("note.sort", row), (error) => tell.failed(error));
  const { drag, yours } = useTreeDrag({ pages, shown: listed.shown, open, orders, expand, carry });
  const connect = useConnect({ pages: yours, line, library: snapshot?.library.id, notes, connects: snapshot?.connects ?? [], at, onOpen });
  const connecting: SideConnect = {
    bar: connect.bar, chosen: connect.chosen, choosing: connect.choosing, choose: line ? connect.choose : undefined,
    together: line ? { pages: (id) => (connect.choosing ? [...new Set([...connect.chosen, id])] : [id]), go: connect.start } : undefined,
  };
  return { pages, listed, yours, unfolded, expand, toggle, marked, orders, drag, connect, connecting };
}

/** The side where it is a drawer over the page: while the app's own sidebar is folded away, and on a phone. */
export interface Drawer { out: boolean; nav: RefObject<HTMLElement | null>; show(): void; tuck(): void }
export function useDrawer(): Drawer {
  const [out, setOut] = useState(false);
  const nav = useRef<HTMLElement>(null);
  // Open, it is a sheet the user opened: what comes up on its own keeps off it (shell/inUse.ts). Before it is drawn, so
  // the bottom line already under it is out of sight by then.
  useLayoutEffect(() => {
    const drawn = nav.current;
    return out && drawn && getComputedStyle(drawn).position !== "static" ? holdCard(drawn) : undefined;
  }, [out]);
  return useMemo(() => ({ out, nav, show: () => setOut(true), tuck: () => setOut(false) }), [out]);
}

/** The frame around an open goal: its side, in the app's own sidebar (`host`) or in the drawer, and what is open. */
export function FolderFrame({ name, host, drawer, side, part, orders, style, cards, children }: {
  name: string;
  host: HTMLElement | null;
  drawer: Drawer;
  side: ReactNode;
  /** The middle lays itself out in it (middle.css); on a phone it is a page of the notes. */
  part?: "side";
  orders: OrdersHere;
  style?: CSSProperties;
  /** The cards that come up over it. */
  cards?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageOrdersContext.Provider value={orders}>
      <section className="notes" aria-label={name} data-drawer={drawer.out || undefined} data-side={host ? "app" : undefined} data-scope="" data-part={part}>
        {host
          ? createPortal(<nav className="nt-side nt-in-app" aria-label={t("notes.pages")}>{side}</nav>, host)
          : <nav ref={drawer.nav} className="nt-side" aria-label={t("notes.pages")}>{side}</nav>}
        <button type="button" className="nt-scrim" aria-label={t("common.close")} onClick={drawer.tuck} />
        <div className="nt-main" style={style}>{children}</div>
        {cards}
      </section>
    </PageOrdersContext.Provider>
  );
}

/** That the notes' folder on this Mac is not there, over what is open. */
export function LibraryMissing({ notes }: { notes: NotesSnapshot | undefined }) {
  return notes?.library.error ? <p className="nt-banner">{t("notes.libraryMissing", { root: notes.library.root })}</p> : null;
}
