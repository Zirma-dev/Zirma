/** "Links" in the side of an open goal (docs/design/desk.md §17.1): one line each, in the order the user drags them to;
 * first those in no group, then the groups the user made, each a name that folds its links away. A link goes into a group by
 * being dragged onto its name or between two in it, or from its ···, and out again onto "Links" itself. An address dragged
 * from elsewhere goes where it is let go. */
import { useMemo, useState, type DragEvent } from "react";
import { GROUP_MAX, type KeptItem } from "@zirma/module-goals/types";
import { t } from "../../i18n/index.ts";
import { useTell } from "../../shell/Tell.tsx";
import { carried, dropped, edgeOf, heldItem, holdItem, useDropPlaces } from "./drag.ts";
import { ActMenu, type Act } from "./Float.tsx";
import { groupRow, linkGroupRow, unfoldGroup, useFolds } from "./folds.ts";
import { ItemPick } from "./ItemPick.tsx";
import { besideOf, inUse, isWeb, itemFrom } from "./middle.ts";
import { itemName, ItemMark } from "./names.tsx";
import { isTheirs, keptActs, nearby, type LinkPlace, type OpenGoal } from "./openGoal.ts";
import { SideGroup, SideRow } from "./Side.tsx";
import { hasPanes } from "./webPanes.ts";
import { hostOf } from "./where.ts";

const WEBS = ["web"] as const, NO_GROUPS: readonly string[] = [];

/** What a menu is of: a link, or a group by its name. */
type Menu = { by: HTMLElement } & ({ link: KeptItem } | { group: string });

export function SideLinks({ opened, tuck }: { opened: OpenGoal; tuck(): void }) {
  const { goal, pool, making, middle, lists } = opened, { info } = pool, { groups = NO_GROUPS } = lists;
  const tell = useTell();
  const used = inUse(middle), beside = besideOf(middle);
  const links = useMemo(() => lists.kept.filter((one) => one.kind === "web"), [lists]);
  const inGroup = (group?: string) => links.filter((one) => one.group === group);
  const groupOf = (item: string) => links.find((one) => itemFrom(one) === item)?.group;
  const folds = useFolds(), fold = folds(groupRow(goal.id, "web"), true);
  const place = useDropPlaces<"before" | "after" | "inside">();
  const [adding, setAdding] = useState<{ by: HTMLElement; group?: string } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  /** The group being named: one there is, or a new one, with the link that is to be in it. */
  const [naming, setNaming] = useState<{ group: string | null; link?: string } | null>(null);
  const near = useMemo(() => (adding ? nearby({ pool, goal, lists }, "web") : []), [adding, pool, goal, lists]);

  const open = (item: string) => { opened.open(item); tuck(); };
  const add = (by: HTMLElement, group?: string) => setAdding((was) => (was?.by === by ? null : { by, group }));
  const begin = (link?: string) => { unfoldGroup(goal.id, "web"); setNaming({ group: null, link }); };
  const named = (said: string | null) => {
    setNaming(null);
    const name = said?.replace(/\s+/g, " ").trim(), { group = null, link } = naming ?? {};
    if (!name || name === group) return;
    // A link that was to be in a new one goes into the one there is.
    if (groups.includes(name)) { if (link) opened.place([link], { group: name }); else tell.say({ text: t("shelf.group.taken", { name }) }); return; }
    if (group === null) opened.groups.make(name, link ? [link] : []); else opened.groups.rename(group, name);
  };

  /* ── Let go here ── */
  /** The link of this goal's that is held, if one is. */
  const held = () => { const item = heldItem(); return item !== null && links.some((one) => itemFrom(one) === item) ? item : null; };
  const isAddress = (event: DragEvent) => carried(event.dataTransfer) === "address";
  const letGo = (event: DragEvent<HTMLElement>, to: LinkPlace) => {
    const link = held();
    if (link !== null) opened.place([link], to);
    else void dropped(event, making).then((come) => { if (come.length) opened.keep(come, to); });
  };
  /** On a name: what goes in is last there. A link that is in it already stays where it is. */
  const onName = (group?: string) => place(group === undefined ? "links" : `in:${group}`, (event) => (isAddress(event) || (held() !== null && groupOf(held()!) !== group) ? "inside" : null), (event) => letGo(event, { group }));

  const row = (entry: KeptItem, depth: number) => {
    const item = itemFrom(entry), name = itemName(entry, item, info, middle.web), { group } = entry;
    const next = () => { const beside = inGroup(group).map(itemFrom); return beside[beside.indexOf(item) + 1]; };
    return (
      <SideRow key={item} depth={depth} mark={<ItemMark item={item} info={info} />} name={name} title={`${name}\n${hostOf(item)}`} current={used === item} lit={beside === item} onOpen={() => open(item)}
        onDrag={(event) => holdItem(event, item, name)} onMenu={(by) => setMenu((was) => (was?.by === by ? null : { link: entry, by }))}
        drop={place(item, (event) => (isAddress(event) || (held() !== null && held() !== item) ? edgeOf(event) : null), (event, edge) => letGo(event, { before: edge === "before" ? item : next(), group }))} />
    );
  };
  const groupRows = (group: string) => {
    const inside = inGroup(group), kids = inside.length ? folds(linkGroupRow(goal.id, group), true) : null;
    const isOut = (item: string | null) => inside.some((one) => itemFrom(one) === item);
    // A group is only a name the user gave: a row with no icon, as the shelf's are in its tree.
    return [
      <SideRow key={`in:${group}`} depth={0} {...kids} name={group} lit={!kids?.open && (isOut(used) || isOut(beside))} onOpen={() => kids?.onToggle()} drop={onName(group)}
        onMenu={(by) => setMenu((was) => (was?.by === by ? null : { group, by }))} add={{ label: t("desk.add.link"), run: (by) => add(by, group) }}
        naming={naming?.group === group ? { label: t("shelf.group.name"), most: GROUP_MAX, done: named } : undefined} />,
      ...(kids?.open ? inside.map((one) => row(one, 1)) : []),
    ];
  };
  const swap = (at: number, by: number) => opened.groups.order(groups.toSpliced(at, 1).toSpliced(at + by, 0, groups[at]!));
  const groupActs = (group: string): Act[] => {
    const at = groups.indexOf(group);
    return [
      { icon: "write", name: t("shelf.group.rename"), run: () => setNaming({ group }) },
      ...(at > 0 ? [{ icon: "up" as const, name: t("shelf.group.up"), run: () => swap(at, -1) }] : []),
      ...(at < groups.length - 1 ? [{ icon: "down" as const, name: t("shelf.group.down"), run: () => swap(at, 1) }] : []),
      { icon: "close", name: t("shelf.group.remove"), run: () => opened.groups.remove(group) },
    ];
  };
  /** Where a link can go from its ···: the other way than dragging it there. */
  const goes = ({ group, ...entry }: KeptItem): Act[] => {
    const item = itemFrom(entry);
    return [
      ...groups.filter((one) => one !== group).map((one) => ({ name: one, run: () => opened.place([item], { group: one }) })),
      ...(group === undefined ? [] : [{ name: t("shelf.group.none"), run: () => opened.place([item], {}) }]),
      { icon: "plus", name: t("shelf.group.new"), run: () => begin(item) },
    ];
  };
  const theirs = used !== null && isWeb(used) && isTheirs(opened, used);
  return (
    <>
      <SideGroup icon="link" hue="pink" name={t("desk.links")} add={t("desk.add.link")} adds="card" onAdd={(by) => add(by)} fold={fold} has={links.length > 0 || groups.length > 0 || !!naming} lit={theirs} drop={onName()}>
        {inGroup().map((one) => row(one, 0))}
        {groups.flatMap(groupRows)}
        {naming?.group === null && <SideRow depth={0} name="" onOpen={() => undefined} naming={{ label: t("shelf.group.name"), most: GROUP_MAX, done: named }} />}
      </SideGroup>
      {menu && ("group" in menu
        ? <ActMenu key={`in:${menu.group}`} by={menu.by} label={menu.group} acts={groupActs(menu.group)} onClose={() => setMenu(null)} />
        : <ActMenu key={itemFrom(menu.link)} by={menu.by} label={info.name(itemFrom(menu.link))} acts={keptActs(opened, itemFrom(menu.link))} to={{ label: t("shelf.moveTo"), acts: goes(menu.link) }} onClose={() => setMenu(null)} />)}
      {adding && (
        <ItemPick key={adding.group ?? ""} by={adding.by} label={t("desk.add.link")} kinds={WEBS} near={near} nearName={t("theme.add.fromLinks")} has={(item) => isTheirs(opened, item)} pool={pool} making={making}
          onPick={(come) => opened.keep(come, { group: adding.group })} onMade={open} onWeb={hasPanes ? (address) => { setAdding(null); opened.browse(address); tuck(); } : undefined}
          onGroup={adding.group === undefined ? () => { setAdding(null); begin(); } : undefined} onClose={() => setAdding(null)} />
      )}
    </>
  );
}
