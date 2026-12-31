/** What the app's search (⌘K, shell/Palette.tsx) finds of the goals (docs/design/desk.md §17.1): goals, their workbenches
 * and the links kept in them, by their names; their notes it finds as it finds any note. While the user is among the
 * goals, a note one keeps from outside its folder opens there too, not on the notes' page; and the views lately open and
 * every goal are listed before anything is typed, so another is a press away. */
import type { GoalsKept } from "@zirma/module-goals/types";
import type { StateResponse } from "@zirma/protocol";
import { t } from "../../i18n/index.ts";
import { goalOf, itemAddress, snapshotOf } from "../../modules.ts";
import { query } from "../../reads.ts";
import type { FindItem, GoalSource } from "../../shell/find.ts";
import { benchesNow, listsNow } from "./benchBook.ts";
import { goalNotes } from "./lists.ts";
import { isPage, isWeb, itemFrom } from "./middle.ts";
import { BenchMark, benchName, chatNames, GoalMark, itemInfo, itemName, overviewIcons, viewName, ViewMark } from "./names.tsx";
import { recentViews } from "./recent.ts";
import { orderOf, rowsOf } from "./shelfRows.ts";
import { hostOf } from "./where.ts";

/** How many of each kind are listed; typing more narrows them. */
const EACH = 5;

export function goalSource(state: StateResponse, { here, phone, panes, onGoal, onLink }: {
  /** The user is among the goals. */
  here: boolean;
  /** A phone has no two items side by side: neither a view nor a workbench is listed there. */
  phone: boolean;
  /** The app shows a web page in the goal; without, it opens in the user's browser. */
  panes: boolean;
  /** To an address of the goals' page. */
  onGoal(address: string): void;
  onLink(url: string): void;
}): GoalSource | undefined {
  const snapshot = snapshotOf(state, "goal");
  if (!snapshot?.goals.length) return undefined;
  const kept = query<GoalsKept>("goal.kept", {}, { follows: goalNotes, looked: true, after: (event) => event.kind === "goal.benches" });
  const find = (typed: string, keptIn: GoalsKept | undefined): FindItem[] => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length && !here) return [];
    const pages = snapshotOf(state, "note")?.pages ?? [];
    const info = itemInfo(pages, snapshotOf(state, "link")?.clips ?? [], chatNames(state.conversations, state.runs)), icons = overviewIcons(snapshot.goals, pages);
    // As they stand on the shelf, those put away last.
    const byId = new Map(snapshot.goals.map((goal) => [goal.id, goal]));
    const active = orderOf(rowsOf(snapshot.goals, snapshot.groups ?? [])).map((id) => byId.get(id)!), goals = [...active, ...snapshot.goals.filter((goal) => goal.state !== "active")];
    const goalRow = (goal: (typeof goals)[number]): FindItem => ({
      kind: "goal", id: `goal:${goal.id}`, label: goal.name, icon: "folder", mark: <GoalMark icon={icons.get(goal.id) ?? null} hue={goal.hue} />,
      detail: goal.state === "active" ? undefined : t("shelf.archived"), run: () => onGoal(goal.id),
    });
    if (!words.length) {
      const there = new Set(pages.map((page) => page.id));
      const views = phone ? [] : recentViews(goals, (page) => there.has(page));
      return [
        ...views.map((view): FindItem => ({
          kind: "view", id: `view:${view.address}`, label: viewName(view, info), icon: "desk", mark: <ViewMark view={view} info={info} />, detail: view.goal.name, run: () => onGoal(view.address),
        })),
        ...active.map(goalRow),
      ];
    }
    const has = (name: string) => { const low = name.toLowerCase(); return words.every((word) => low.includes(word)); };
    const keeps = goals.flatMap((goal) => (listsNow(goal, { kept: keptIn?.[goal.id] ?? [], hand: [] })?.kept ?? [])
      .map((entry) => ({ goal, item: itemFrom(entry), name: itemName(entry, itemFrom(entry), info) })));
    return [
      ...goals.filter((goal) => has(goal.name)).slice(0, EACH).map(goalRow),
      ...(phone ? [] : goals.flatMap((goal) => benchesNow(goal).filter((row) => !row.archived && has(benchName(row))).map((row): FindItem => ({
        kind: "bench", id: `bench:${goal.id}/${row.id}`, label: benchName(row), icon: "desk", mark: <BenchMark hue={goal.hue} />, detail: goal.name, run: () => onGoal(itemAddress(goal, null, row.id)),
      }))).slice(0, EACH)),
      ...(here && !phone ? keeps : []).filter(({ item, name }) => isPage(item) && has(name) && pages.some((page) => page.id === item)).slice(0, EACH).map(({ goal, item, name }): FindItem => ({
        kind: "note", id: `goal-note:${goal.id}/${item}`, same: item, label: name, icon: "write", detail: goal.name, run: () => onGoal(itemAddress(goal, item)),
      })),
      ...keeps.filter(({ item, name }) => isWeb(item) && (has(name) || has(hostOf(item)))).slice(0, EACH).map(({ goal, item, name }): FindItem => ({
        kind: "link", id: `goal-link:${goal.id}/${item}`, same: item, label: name, icon: "link", detail: goal.name, loose: !has(name), run: () => (panes ? onGoal(itemAddress(goal, item)) : onLink(item)),
      })),
    ];
  };
  return { here, kept, find, goalOf: (note) => goalOf(state, note)?.name };
}
