/** An open goal on a phone (docs/design/desk.md §17.9): its overview, in one column. A phone has no middle, so there are no
 * workbenches: a page opens on the notes' own page, and a link in the browser. The goal's pages are in the notes' drawer
 * (Goals.tsx), and a question in the bar goes to its main thread as anywhere (core refs.ts). */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { GoalDetail } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import type { Conversation } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { mainAbout } from "../../modules.ts";
import type { PageLine } from "../../shell/about.ts";
import { Icon } from "../../shell/icons.tsx";
import { ownPage } from "./lists.ts";
import type { ItemInfo } from "./names.tsx";
import { EMPTY, isWeb } from "./middle.ts";
import { Overview } from "./Overview.tsx";
import { useGoalItems, type OpenGoal } from "./openGoal.ts";
import { PhoneLists } from "./PhoneLists.tsx";
import { isKnown, notesShared } from "./shared.ts";
import { useGoalWorld } from "./world.ts";

export function OnPhone({ goal, refresh, pages, covers, info, conversations, line, problem, onPage, onCard }: {
  goal: GoalDetail;
  refresh(): void;
  pages: readonly NotePage[] | undefined;
  covers: ReadonlySet<string>;
  info: ItemInfo;
  conversations: readonly Conversation[] | undefined;
  /** The bar under the page. */
  line: PageLine | undefined;
  /** That the goal could not be read again, with the way to try; null while it could. */
  problem: ReactNode;
  onPage(page: string): void;
  /** The goal's own card. */
  onCard(): void;
}) {
  const { position } = useClient(), { cursor } = useGoalWorld();
  const [shared] = useState(() => notesShared(position));
  const { has, failed } = useGoalItems(goal, { pages, covers, info, conversations, shared });
  const opened = useMemo<OpenGoal>(() => {
    const open = (item: string) => { if (isWeb(item)) window.open(item, "_blank", "noopener"); else onPage(item); };
    return { ...has, goal, middle: EMPTY, there: (page) => isKnown(shared, page, cursor) || !!info.page(page), open, beside: open, browse: (address) => { if (address) open(address); } };
  }, [has, goal, shared, cursor, info, onPage]);
  // The answer comes over the bar, as anywhere on a phone; only which conversation it is in is the goal's to say.
  const [begun, setBegun] = useState<string | null>(null), goesOn = goal.thread ?? begun, holdTalks = line?.holdTalks;
  const about = useMemo(() => mainAbout(goal, pages ?? []), [goal, pages]);
  useEffect(() => holdTalks?.({ goesOn, holding: null, open: about, take: setBegun }), [holdTalks, goesOn, about]);
  const own = useMemo(() => (pages ?? []).filter((one) => ownPage(one, goal, covers)).map((one) => one.id), [pages, goal, covers]);
  const overview = goal.pages.overview;
  return <Overview opened={opened} words={goal.words} refresh={refresh} overview={overview} icon={(overview && info.page(overview)?.icon) || null} work={null} failed={failed} problem={problem}
    start={<button type="button" className="dk-chip" onClick={onCard} title={t("goals.obj.title")}><Icon name="folder" /><b>{goal.name}</b></button>}><PhoneLists opened={opened} own={own} /></Overview>;
}
