/** An open goal on a phone (docs/design/desk.md §17.9): its overview, in one column. A phone has no middle, so there are no
 * workbenches: a page opens on the notes' own page, and a link in the browser. The goal's pages are in the notes' drawer
 * (Goals.tsx), and a question in the bar goes to its main thread as anywhere (core refs.ts). */
import { useMemo, useState, type ReactNode } from "react";
import type { GoalDetail } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import type { Conversation } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { ownPage } from "./lists.ts";
import type { ItemInfo } from "./names.tsx";
import { EMPTY, isWeb } from "./middle.ts";
import { Overview } from "./Overview.tsx";
import { useGoalItems, type OpenGoal } from "./openGoal.ts";
import { isKnown, notesShared } from "./shared.ts";
import { useGoalWorld } from "./world.ts";

export function OnPhone({ goal, refresh, pages, covers, info, conversations, problem, onPage, onCard }: {
  goal: GoalDetail;
  refresh(): void;
  pages: readonly NotePage[] | undefined;
  covers: ReadonlySet<string>;
  info: ItemInfo;
  conversations: readonly Conversation[] | undefined;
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
    return { ...has, goal, middle: EMPTY, there: (page) => isKnown(shared, page, cursor) || !!info.page(page), open, beside: open };
  }, [has, goal, shared, cursor, info, onPage]);
  const near = useMemo(() => (pages ?? []).filter((one) => ownPage(one, goal, covers)).sort((a, b) => b.mtime - a.mtime).map((one) => one.id), [pages, goal, covers]);
  const overview = goal.pages.overview;
  return <Overview opened={opened} words={goal.words} refresh={refresh} overview={overview} icon={(overview && info.page(overview)?.icon) || null} work={null} near={near} failed={failed} problem={problem}
    start={<button type="button" className="dk-chip" onClick={onCard} title={t("goals.obj.title")}><Icon name="folder" /><b>{goal.name}</b></button>} />;
}
