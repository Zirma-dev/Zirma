/** The side of an open goal (docs/design/desk.md §17.1), the same whatever is open: the way back to every goal, its
 * overview, its main thread, its notes, its links (SideLinks.tsx), its other conversations (SideChats.tsx). The notes are
 * its folder in the notes' own tree (sideNotes.tsx), and after them the pages taken from elsewhere, which are only
 * pointed to (SideLent.tsx). What is open is lit, the one in use the darker of two. A row pressed fills the middle; dragged
 * over the page, it goes beside what is there (MiddleSheets.tsx). */
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { carried, dropped, holdItem, useDropPlaces } from "./drag.ts";
import { groupRow, useFolds } from "./folds.ts";
import { ItemMark } from "./names.tsx";
import { besideOf, inUse, isPage, itemFrom, THREAD_ITEM } from "./middle.ts";
import { Side, SideGroup, SideRow } from "./Side.tsx";
import { isTheirs, nearby, type OpenGoal } from "./openGoal.ts";
import { ItemPick } from "./ItemPick.tsx";
import { SideChats, type ChatActs } from "./SideChats.tsx";
import { SideLent } from "./SideLent.tsx";
import { SideLinks } from "./SideLinks.tsx";
import type { SideNotes } from "./sideNotes.tsx";

const PAGES = ["page"] as const;

export function GoalSide({ opened, own, chats, tuck, fresh, settings, onOverview, onAll }: {
  opened: OpenGoal;
  /** The pages of its own folder. */
  own: SideNotes;
  /** Its conversations but the main thread, and what is done with one. */
  chats: ChatActs;
  /** Folds the side away again where it is a drawer, so that what a row of it opened is seen. */
  tuck(): void;
  /** Something new was said in the main thread, not read yet. */
  fresh: boolean;
  settings: ReactNode;
  onOverview(): void;
  onAll(): void;
}) {
  const { goal, pool, making, middle, lists } = opened, { info } = pool;
  const used = inUse(middle), beside = besideOf(middle);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const place = useDropPlaces<"inside">();
  const lent = useMemo(() => lists.kept.filter((one) => one.kind === "page"), [lists]);
  const fold = useFolds()(groupRow(goal.id, "page"), true);
  // One of its pages, or one under a page it has from elsewhere.
  const within = used !== null && isPage(used) && (isTheirs(opened, used) || lent.some((one) => used.startsWith(`${itemFrom(one)}/`)));

  // Folded into a drawer, it goes as soon as something else is out, whatever put it there.
  const tucked = useEffectEvent(tuck);
  useEffect(() => tucked(), [used, beside]);
  const open = (item: string) => { opened.open(item); tuck(); };
  const near = useMemo(() => (adding ? nearby({ pool, goal, lists }, "page") : []), [adding, pool, goal, lists]);
  return (
    <Side label={goal.name} back={t("shelf.all")} onBack={onAll} end={settings} used={used}>
      <SideRow mark={<span className="gl-mark" data-k={goal.hue}><Icon name="home" /></span>} name={t("thing.home")} current={!middle.left} onOpen={() => { onOverview(); tuck(); }} />
      <SideRow mark={<ItemMark item={THREAD_ITEM} info={info} />} name={t("theme.main")} current={used === THREAD_ITEM} lit={beside === THREAD_ITEM} onOpen={() => open(THREAD_ITEM)}
        onDrag={(event) => holdItem(event, THREAD_ITEM, t("theme.main"))} end={fresh && <span className="gl-new" role="img" aria-label={t("theme.main.new")} />} />
      <SideGroup icon="write" hue="yellow" name={t("desk.notes")} add={t("desk.add.page")} adds="card" onAdd={(by) => setAdding((was) => (was === by ? null : by))} acts={own.order} fold={fold} has={own.has || lent.length > 0} lit={within}
        drop={place("notes", (event) => (carried(event.dataTransfer) === "files" ? "inside" : null), (event) => void dropped(event, making).then((come) => { if (come.length) opened.keep(come); }))}>
        <div className="gl-tree" data-k="yellow">{own.tree}</div>
        <SideLent opened={opened} lent={lent} pages={own.all} tuck={tuck} />
      </SideGroup>
      <SideLinks opened={opened} tuck={tuck} />
      <SideChats opened={opened} chats={chats} tuck={tuck} />
      {adding && (
        <ItemPick by={adding} label={t("desk.add.page")} kinds={PAGES} near={near} nearName={t("theme.add.fromNotes")} has={(item) => isTheirs(opened, item)} pool={pool} making={making} blank
          onPick={(come) => opened.keep(come)} onMade={open} onClose={() => setAdding(null)} />
      )}
    </Side>
  );
}
