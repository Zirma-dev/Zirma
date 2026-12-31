/** The shelf's side (docs/design/desk.md §17.1), from the top: every goal (the page beside it, and a tree of them:
 * ShelfTree.tsx), those put away, and the views lately open. Finding one by its name is the app's search (⌘K,
 * findGoals.tsx). The settings are at its foot, as on every page (the app's own). */
import { useMemo } from "react";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { arrowStep } from "./arrows.ts";
import { viewName, ViewMark } from "./names.tsx";
import { recentViews } from "./recent.ts";
import type { Shelved, ShelfTo } from "./shelved.ts";
import { ShelfTree } from "./ShelfTree.tsx";
import { SideLabel, SideRow } from "./Side.tsx";
import { useBooksVersion } from "./useBenches.ts";

export function ShelfSide({ shelved, to, archived, onAll, onGroup, onArchived }: {
  shelved: Shelved; to: ShelfTo;
  /** The folders put away are the ones beside it. */
  archived: boolean;
  onAll(): void; onGroup(group: string): void; onArchived(): void;
}) {
  return (
    <nav className="gl-nav" aria-label={t("page.goals")}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows go through its rows */}
      <div className="gl-nav-scroll" onKeyDown={(event) => arrowStep(event, ".nt-node-main")}>
        <ShelfTree shelved={shelved} to={to} current={!archived} onAll={onAll} onGroup={onGroup} />
        <SideRow mark={<span className="gl-mark"><Icon name="archive" /></span>} name={t("shelf.archived")} current={archived} onOpen={onArchived} />
        <RecentRows shelved={shelved} to={to} />
      </div>
    </nav>
  );
}

/** The views lately open, each by its name over its goal's. */
function RecentRows({ shelved: { goals, pages, info }, to: { view: open } }: { shelved: Shelved; to: ShelfTo }) {
  const version = useBooksVersion();
  const views = useMemo(() => { const there = new Set(pages.map((page) => page.id)); return recentViews(goals, (page) => there.has(page)); }, [goals, pages, version]);
  if (!open || !views.length) return null;
  return (
    <section className="gl-group" aria-label={t("shelf.recent")}>
      <SideLabel>{t("shelf.recent")}</SideLabel>
      {views.map((view) => {
        const { goal, address } = view, name = viewName(view, info);
        return <SideRow key={address} name={name} under={goal.name} title={`${goal.name} / ${name}`} onOpen={() => open(goal, address)} mark={<ViewMark view={view} info={info} />} />;
      })}
    </section>
  );
}
