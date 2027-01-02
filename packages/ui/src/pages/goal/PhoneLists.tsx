/** A goal's notes and its links on a phone, which has no side (docs/design/desk.md §17.9): under "Next" on its overview. The
 * notes are its pages and those it has from elsewhere, the latest first; the links are in the user's order. At most five of
 * each, the rest behind "3 more", unfolded in place. */
import { useMemo, useState } from "react";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { ActMenu } from "./Float.tsx";
import { ItemPick } from "./ItemPick.tsx";
import { isWeb, itemFrom } from "./middle.ts";
import { ItemMark } from "./names.tsx";
import { isTheirs, keptActs, nearby, type OpenGoal } from "./openGoal.ts";

/** How many of a list show before the rest is unfolded. */
const SHOWN = 5;
const LISTS = {
  page: { name: "desk.notes", add: "desk.add.page", from: "theme.add.fromNotes" },
  web: { name: "desk.links", add: "desk.add.link", from: "theme.add.fromLinks" },
} as const;

/** `own`: the pages of its folder. */
export function PhoneLists({ opened, own }: { opened: OpenGoal; own: readonly string[] }) {
  const { lists: { kept }, pool: { info } } = opened;
  const notes = useMemo(() => {
    const changed = (page: string) => info.page(page)?.mtime ?? 0;
    return [...own, ...kept.filter((one) => one.kind === "page").map(itemFrom)].sort((a, b) => changed(b) - changed(a));
  }, [own, kept, info]);
  const links = useMemo(() => kept.filter((one) => one.kind === "web").map(itemFrom), [kept]);
  return <><Items opened={opened} kind="page" items={notes} own={own} /><Items opened={opened} kind="web" items={links} own={own} /></>;
}

function Items({ opened, kind, items, own }: { opened: OpenGoal; kind: keyof typeof LISTS; items: readonly string[]; own: readonly string[] }) {
  const { pool, making } = opened, { info } = pool, words = LISTS[kind], more = items.length - SHOWN;
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ item: string; by: HTMLElement } | null>(null);
  return (
    <section aria-label={t(words.name)}>
      <h2 className="ov-h">{t(words.name)}<button type="button" className="nt-ib" aria-haspopup="dialog" aria-expanded={!!adding} onClick={(event) => setAdding(adding ? null : event.currentTarget)} aria-label={t(words.add)} title={t(words.add)}><Icon name="plus" /></button></h2>
      {(all ? items : items.slice(0, SHOWN)).map((item) => {
        const name = info.name(item), gone = !isWeb(item) && !opened.there(item);
        return (
          <div key={item} className="ov-item" data-gone={gone || undefined}>
            <button type="button" className="ov-item-main" aria-disabled={gone || undefined} title={gone ? t("bench.links.gone") : undefined} onClick={() => { if (!gone) opened.open(item); }}><ItemMark item={item} info={info} /><span>{name}</span></button>
            {!own.includes(item) && <button type="button" className="nt-ib" aria-haspopup="menu" aria-label={t("desks.more", { name })} title={t("desks.moreShort")} onClick={(event) => { const by = event.currentTarget; setMenu((was) => (was?.by === by ? null : { item, by })); }}><Icon name="more" /></button>}
          </div>
        );
      })}
      {!all && more > 0 && <button type="button" className="ov-more-line" onClick={() => setAll(true)}>{t("over.items.more", { n: more })}</button>}
      {adding && (
        <ItemPick by={adding} label={t(words.add)} kinds={[kind]} near={nearby(opened, kind)} nearName={t(words.from)} has={(item) => isTheirs(opened, item)} pool={pool} making={making} blank
          onPick={(come) => opened.keep(come)} onMade={opened.open} onClose={() => setAdding(null)} />
      )}
      {menu && <ActMenu by={menu.by} label={info.name(menu.item)} acts={keptActs(opened, menu.item)} onClose={() => setMenu(null)} />}
    </section>
  );
}
