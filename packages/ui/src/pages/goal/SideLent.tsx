/** The pages a goal has from elsewhere, after those of its own folder (docs/design/desk.md §17.1): each with the pages
 * under it in the notes, unfolded as the folder's own are and in the notes' order. They are only pointed to: a page under
 * one can be opened and put beside here, and is made, renamed, moved and deleted in the notes. */
import { useEffect, useState } from "react";
import type { KeptItem } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { pagesAbove } from "../note/notesModel.ts";
import { orderOf, pagesUnder, usePageOrders } from "../note/order.ts";
import { holdItem } from "./drag.ts";
import { ActMenu } from "./Float.tsx";
import { besideOf, inUse, isPage, itemFrom } from "./middle.ts";
import { itemName, ItemMark } from "./names.tsx";
import { itemActs, keptActs, type OpenGoal } from "./openGoal.ts";
import { SideRow } from "./Side.tsx";

export function SideLent({ opened, lent, pages, tuck }: {
  opened: OpenGoal; lent: readonly KeptItem[];
  /** Every page of the notes. */
  pages: readonly NotePage[];
  tuck(): void;
}) {
  const { pool: { info }, middle } = opened, used = inUse(middle), beside = besideOf(middle), orders = usePageOrders();
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ item: string; mine: boolean; by: HTMLElement } | null>(null);
  // The way to the page in use is open, as in the folder's own tree.
  useEffect(() => { if (used !== null && isPage(used)) setUnfolded((was) => new Set([...was, ...pagesAbove(used)])); }, [used]);
  const toggle = (item: string) => setUnfolded((was) => { const next = new Set(was); if (!next.delete(item)) next.add(item); return next; });
  /** `mine`: it is on the goal's own list, and not only under one that is. */
  const row = (item: string, name: string, depth: number, { mine = false, file = true } = {}) => {
    const under = pagesUnder([...pages], item, orderOf(orders, item)), gone = mine && !opened.there(item), open = unfolded.has(item);
    // One that is only under another has a menu while there is something to put it beside.
    const more = file && (mine || itemActs(opened, item).length > 0);
    return [
      <SideRow key={item} depth={depth} mark={<ItemMark item={item} info={info} />} name={name} title={gone ? t("bench.links.gone") : `${name}\n${item}`} current={used === item} lit={beside === item} gone={gone}
        {...(under.length ? { open, onToggle: () => toggle(item) } : {})}
        // A folder with no page of its own has nothing to open but itself.
        onOpen={() => { if (file) { opened.open(item); tuck(); } else toggle(item); }} onDrag={gone || !file ? undefined : (event) => holdItem(event, item, name)}
        onMenu={more ? (by) => setMenu((was) => (was?.by === by ? null : { item, mine, by })) : undefined} />,
      ...(open ? under.map((page): React.ReactNode => row(page.id, page.title, depth + 1, { file: page.file !== false })) : []),
    ];
  };
  return (
    <>
      {lent.map((entry) => { const item = itemFrom(entry); return row(item, itemName(entry, item, info), 0, { mine: true }); })}
      {menu && <ActMenu key={menu.item} by={menu.by} label={info.name(menu.item)} acts={menu.mine ? keptActs(opened, menu.item) : itemActs(opened, menu.item)} onClose={() => setMenu(null)} />}
    </>
  );
}
