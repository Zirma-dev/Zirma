/** An open goal on a phone (docs/design/desk.md §17.9): the notes' own page over its folder, one page at a time, with its
 * overview (OnPhone.tsx) where Recent is and its pages in the drawer. */
import { useMemo, type ReactNode } from "react";
import type { GoalSummary } from "@zirma/module-goals/types";
import type { NotesSnapshot } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { atTodo } from "../../noteItem.ts";
import { Icon } from "../../shell/icons.tsx";
import { SheetCards, SheetDoc, SheetHelp, SheetHistory, SheetTop, sheetWidth } from "../note/NoteSheet.tsx";
import { NotesSide } from "../note/NoteTree.tsx";
import { usePickOffer } from "../note/pickOffer.ts";
import { useNewPages } from "../note/useNewPages.ts";
import { useNoteSheet, type Sheet } from "../note/useNoteSheet.ts";
import { useOpenPage } from "../note/useOpenPage.ts";
import { usePageMoves } from "../note/usePageMoves.ts";
import { openHere } from "../note/useTreeDrag.ts";
import { FolderFrame, LibraryMissing, useDrawer, useFolderPages, type ForNotes } from "./folder.tsx";
import { NextNow } from "./NextNow.tsx";
import { within } from "./PageSheet.tsx";
import { useGoalWorld } from "./world.ts";

const NONE_KEPT: [] = [], NOTHING = () => undefined;

export function PhoneFolder({ goal, notes: snapshot, covers, page, head, home, go, forNotes }: {
  goal: GoalSummary;
  notes: NotesSnapshot | undefined;
  covers: ReadonlySet<string>;
  /** The page of the folder that is open, as the address names it; null on the overview. */
  page: string | null;
  /** Over the folder's pages: the way back to the folders, and whose folder it is. */
  head: ReactNode;
  home: ReactNode;
  go(page: string, address?: string): void;
  forNotes: ForNotes;
}) {
  const { line, proposals, runs } = forNotes, { page: item, todo } = page === null ? { page: null, todo: null } : atTodo(page);
  const pages = useMemo(() => snapshot?.pages ?? [], [snapshot?.pages]);
  const drawer = useDrawer(), moves = usePageMoves({ go, cursor: useGoalWorld().cursor });
  const open = useOpenPage({ item, snapshot, pages, moves, go, tuck: drawer.tuck }), { at, detail, openPage } = open;
  const folder = useFolderPages({ notes: snapshot, folder: goal.folder, covers, line, proposals, used: at, at, open: openHere(open, moves), onOpen: (id) => void openPage(id) });
  const { listed, yours, unfolded, expand, marked, orders, connect } = folder;
  const makes = useNewPages({ open, moves, runs, expand, folder: goal.folder, recent: false });
  const sheet = useNoteSheet({ ...forNotes, snapshot, pages, listed, yours, open, moves, makes, go, focus: todo, orders, connect, expand });
  usePickOffer({ line, pages: yours, at, detail, begin: sheet.starters, blank: sheet.blank, orders: orders.orders });

  const path = within(goal.folder, sheet);
  const drawn: Sheet = {
    ...sheet, crumbs: at ? [{ id: null, name: goal.name }, ...path.crumbs] : [], above: path.above, backLabel: path.above ? sheet.backLabel : t("notes.backDesk"), leaveLabel: t("thing.home"),
  };
  return (
    <FolderFrame name={goal.name} host={null} drawer={drawer} orders={orders} style={sheetWidth(drawn)}
      side={<NotesSide yours={yours} kept={NONE_KEPT} at={at} open={unfolded} marked={marked} fresh={null} deleted={0} scope={{ root: goal.folder, head }}
        connect={folder.connecting} drag={folder.drag} onOpen={(id) => void openPage(id)} onNew={(parent) => void makes.newPage(parent)} onToggle={folder.toggle} onDeleted={NOTHING} />}
      cards={<>{drawn.answer.card}{connect.card}<SheetCards sheet={drawn} /></>}>
      <SheetTop sheet={drawn} tools={at && <NextNow goal={goal} />} lead={<button type="button" className="nt-ib nt-only-narrow" onClick={drawer.show} aria-label={t("notes.pages")}><Icon name="rail" /></button>} />
      <LibraryMissing notes={snapshot} />
      <div className="nt-scroll">
        {!at && home}
        <SheetDoc sheet={drawn} connectBar={connect.bar && <div className="nt-connect-here nt-only-narrow">{connect.bar}</div>} />
      </div>
      <SheetHistory sheet={drawn} />
      <SheetHelp sheet={drawn} />
    </FolderFrame>
  );
}
