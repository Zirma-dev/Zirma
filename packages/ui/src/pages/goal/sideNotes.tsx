/** The notes in a goal's side (docs/design/desk.md §17.1): its folder's pages in the notes' own tree (NoteTree.tsx
 * `FolderTree`), and what is done to a page there. Any of them may be open in the middle, so the words there are saved
 * before one is moved, renamed or deleted, and the middle follows it. */
import type { ReactNode } from "react";
import type { NotePage, NotesSnapshot } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { FolderTree, TopOrder } from "../note/NoteTree.tsx";
import { useNoteOps } from "../note/ops.ts";
import type { OrdersHere } from "../note/order.ts";
import { usePickOffer } from "../note/pickOffer.ts";
import { useMadeFromNotes } from "../note/tidying.ts";
import { holdItem } from "./drag.ts";
import { useFolderPages, type ForNotes } from "./folder.tsx";
import { besideOf, inUse, isPage, stillThere } from "./middle.ts";
import { itemActs, type OpenGoal } from "./openGoal.ts";
import { know, type NotesShared } from "./shared.ts";
import type { Middle } from "./useMiddle.ts";

const NONE_BEGUN: readonly string[] = [];

export interface SideNotes {
  /** The folder's pages; and whether there are any. */
  tree: ReactNode; has: boolean;
  /** Which order its top level is in, to choose another; null with fewer than two pages there. */
  order: ReactNode;
  orders: OrdersHere;
  /** Every page of the notes that can be listed, for what is under one taken from elsewhere (SideLent.tsx). */
  all: readonly NotePage[];
  /** What a talk about several pages is doing (Connect: saving, putting in), to say over the middle; and its card. */
  status: ReactNode; card: ReactNode;
}

export function useSideNotes({ opened, middle: { state, apply, moved, flush }, notes, covers, shared, follow, tuck, forNotes: { line, proposals, runs, receipts } }: {
  opened: OpenGoal;
  middle: Middle;
  notes: NotesSnapshot | undefined;
  covers: ReadonlySet<string>;
  shared: NotesShared;
  follow(page: string): void;
  /** Folds the side away again where it is a drawer. */
  tuck(): void;
  forNotes: ForNotes;
}): SideNotes {
  const { tell, act, op, nameTaken, toTrash } = useNoteOps();
  const { goal, making } = opened;
  const pageOf = (item: string | null) => (item !== null && isPage(item) ? item : null), used = pageOf(inUse(state));
  const open = (page: string) => { tuck(); follow(page); };
  /** A sheet that cannot save its words stops what was to be done. */
  const saved = async () => { const all = await flush(); if (!all) tell.say({ text: t("desks.draft") }); return all; };
  const { pages, listed, yours, unfolded, expand, toggle, marked, orders, drag, connect, connecting } = useFolderPages({
    notes, folder: goal.folder, covers, line, proposals, used, at: null, open: { save: saved, moved }, carry: (event, page) => holdItem(event, page.id, page.title), onOpen: open,
  });
  usePickOffer({ line, pages: yours, at: null, detail: null, begin: notes?.starters ?? NONE_BEGUN, blank: false, orders: orders.orders });
  // A page Zirma made from the bar opens in the sheet in use; while nothing is out, from here.
  useMadeFromNotes(runs, receipts, (page) => { if (inUse(state) === null) { know(shared, page); follow(page); } });

  const titleOf = (page: string) => pages.find((one) => one.id === page)?.title ?? page.split("/").pop()!;
  const add = async (parent: string) => {
    if (!await saved()) return;
    const made = await making.page(undefined, parent);
    if (made) { expand(parent); follow(made); }
  };
  const rename = act(async (page: string, said: string) => {
    const next = said.trim();
    if (!next || next === titleOf(page) || !await saved()) return;
    const answer = await op("note.move", { id: page, title: next }).catch(nameTaken);
    if (!answer?.id) return;
    const became = titleOf(answer.id);
    if (became !== next) tell.say({ text: t("notes.titleCleaned", { title: became }) });
    moved(page, answer.id);
  });
  const remove = act(async (page: string) => {
    if (!await saved()) return;
    await toTrash(page, titleOf(page), () => apply((was) => stillThere(was, (one) => one !== page && !one.startsWith(`${page}/`)), false), () => undefined);
  });
  return {
    has: yours.length > 0, orders, all: listed.linkable, status: connect.status, card: connect.card,
    order: <TopOrder pages={yours} top={goal.folder} />,
    tree: <FolderTree pages={yours} root={goal.folder} used={used} beside={pageOf(besideOf(state))} open={unfolded} marked={marked} connect={connecting} drag={drag} acts={(page) => itemActs(opened, page.id)}
      onOpen={open} onNew={(parent) => void add(parent)} onToggle={toggle} onRename={(page, name) => void rename(page, name)} onRemove={(page) => void remove(page)} />,
  };
}
