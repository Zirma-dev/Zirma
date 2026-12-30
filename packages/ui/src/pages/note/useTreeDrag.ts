/** Dragging in the tree (notes.md 4.5): a page dropped on another's top or bottom edge goes before or after it, on its
 * middle inside it. Under another parent it moves (its file and the pages under it, links following), then takes its
 * place there. */
import { useState } from "react";
import type { NotePage } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import type { TreeDrag } from "./NoteTree.tsx";
import { dropPlan } from "./notesModel.ts";
import { useNoteOps } from "./ops.ts";
import type { OrdersHere } from "./order.ts";
import type { OpenPage } from "./useOpenPage.ts";
import type { PageMoves } from "./usePageMoves.ts";

/** What is open while the tree is dragged in: a page of it may be the one dragged, or under it. */
interface Opened {
  /** Saves its words before `page` moves. False stops that. */
  save(page: string): Promise<boolean>;
  /** The page went from one id to another: what is open goes with it. */
  moved(from: string, to: string): void;
}

/** The one page open beside the tree. */
export const openHere = ({ at, saved }: OpenPage, moves: PageMoves): Opened => {
  const under = (page: string) => !!at && (at === page || at.startsWith(`${page}/`));
  return {
    save: async (page) => !under(page) || saved(),
    moved: (from, to) => { if (under(from)) moves.openNew(to + at!.slice(from.length)); },
  };
};

export function useTreeDrag({ pages, shown, open, orders, expand, carry }: {
  pages: NotePage[];
  /** The pages listed here (listed.ts). */
  shown: readonly NotePage[];
  open: Opened;
  /** This device's order for each level: a page put before or after another makes its level the user's own order. */
  orders: OrdersHere;
  /** Opens a page's row in the tree, so the page dropped into it is seen. */
  expand(page: string): void;
  /** What else a page dragged carries. */
  carry?: TreeDrag["carry"];
}): { drag: TreeDrag; /** The user's pages, in the order a drop just gave them. */ yours: NotePage[] } {
  const { tell, act, op, nameTaken } = useNoteOps();
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<TreeDrag["over"]>(null);
  // A drop shows its order at once; the page list from the home node takes over once it has it (put down while
  // rendering, so the order never flickers back).
  const [placed, setPlaced] = useState<{ parent: string | null; ids: string[] } | null>(null);
  if (placed && placed.ids.every((id, rank) => pages.find((one) => one.id === id)?.rank === rank)) setPlaced(null);
  const yours = shown.filter((one) => !one.zirma)
    .map((one) => (placed && one.parent === placed.parent && placed.ids.includes(one.id) ? { ...one, rank: placed.ids.indexOf(one.id) } : one));

  const dropPage = act(async () => {
    const id = held, target = over;
    setHeld(null);
    setOver(null);
    const plan = id && target ? dropPlan(pages, yours, id, target) : null;
    if (!id || !plan) return;
    let now = id;
    if (plan.move) {
      if (!await open.save(id)) return;
      const moved = await op("note.move", { id, parent: plan.parent }).catch(nameTaken);
      if (!moved?.id) return;
      now = moved.id;
      tell.say({ text: plan.parent ? t("notes.moved", { to: plan.parent.split("/").pop()! }) : t("notes.movedTop") });
      open.moved(id, now);
    }
    if (plan.into) { expand(plan.into); return; }
    const ids = plan.order(now);
    // Put before or after another: the user's own order for the pages there, so the tree shows them in that order.
    orders.set(plan.parent, "place");
    setPlaced({ parent: plan.parent, ids });
    await op("note.order", { parent: plan.parent, ids }).catch((error: unknown) => { setPlaced(null); throw error; });
  });

  return {
    yours,
    drag: {
      held, over, carry,
      start: setHeld,
      hover: setOver,
      drop: () => void dropPage(),
      end: () => { setHeld(null); setOver(null); },
    },
  };
}
