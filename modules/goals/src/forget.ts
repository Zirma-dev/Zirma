/** What goes from the goals once an account is disconnected (module-kit `forget`, docs/design/google-mcp.md §9): the line
 * on what a goal is for, where Zirma wrote it after reading the account and the user does not keep it, and the rows on a
 * goal of pages and links that went with it. A goal itself is the user's. */
import { eventsAbout, forgetEvents, recordDomainEvent, type Work, type World, type Written } from "@zirma/module-kit";
import type { NotesPages } from "@zirma/module-notes";
import { goalItems, holdOnBench, takeItems } from "./benches.ts";
import { goalDetail, goalPages, listGoals, updateGoal } from "./domain.ts";
import { ITEM_PUT, ITEM_TAKEN } from "./given.ts";
import { WORDED } from "./purpose.ts";
import { sameUrl, type BenchItem, type GoalLine, type GoalSummary } from "./types.ts";

interface Line { goal: GoalSummary; before: GoalLine; after: GoalLine; seqs: number[] }
/** The goals this work gave a line, with what stood there before it and what it wrote last. */
function linesIn(world: World, { events }: Work): Line[] {
  return listGoals(world).flatMap((goal) => {
    const its = events.filter((event) => event.kind === WORDED && event.subject === `goal:${goal.id}`);
    if (!its.length || !goal.sentence) return [];
    const { sentence, words } = its.at(-1)!.payload as unknown as GoalLine;
    return [{ goal, before: (its[0].payload as unknown as { was: GoalLine }).was, after: { sentence, words }, seqs: its.map((event) => event.seq) }];
  });
}

export const wroteGoals = (world: World, work: Work): Written[] => linesIn(world, work).map(({ goal }) => ({ ref: `goal:${goal.id}`, title: goal.sentence, also: [`note:${goal.page}`] }));

/** `links`: whether an address is still among the user's links. `also`: the other names of what goes. */
export function takeGoals(world: World, notes: NotesPages, linked: (url: string) => boolean, work: Work, refs: ReadonlySet<string>, also: ReadonlySet<string> = new Set()): void {
  world.tx(() => {
    let count = 0;
    for (const { goal, before, after, seqs } of linesIn(world, work)) {
      if (!refs.has(`goal:${goal.id}`)) continue;
      const now = goalDetail(world, notes.library(world).library, goal.id);
      // Another line by now: the user's.
      if (now.sentence !== after.sentence || now.words !== after.words) continue;
      updateGoal(world, notes, goal.id, { sentence: before.sentence, words: before.words }, after);
      notes.forgetWords(world, goalPages(world, goal.id).goal, [after.sentence, after.words]);
      forgetEvents(world, { seqs });
      count += 1;
    }
    for (const goal of listGoals(world)) count += takeRows(world, notes, goal, (item) => (item.kind === "page" ? refs.has(`note:${item.page}`) && notes.library(world).library.read(item.page) === null
      : item.kind === "web" && [...also].some((ref) => ref.startsWith(AT) && sameUrl(ref.slice(AT.length), item.url)) && !linked(item.url)));
    if (count) recordDomainEvent(world, { kind: "goal.forgotten", sameWords: true, subject: "goal", payload: { count } });
  });
}
const AT = "link-at:";

/** The rows of a goal, and of its workbenches, that name what is gone leave, and with them what the history and the log
 * have of them. */
function takeRows(world: World, notes: NotesPages, goal: GoalSummary, gone: (item: BenchItem) => boolean): number {
  let count = 0;
  forgetEvents(world, { seqs: eventsAbout(world, { after: 0, subjects: [`goal:${goal.id}`] }).filter(({ kind, payload }) => (kind === ITEM_PUT || kind === ITEM_TAKEN) && gone(payload.item as BenchItem)).map((event) => event.seq) });
  for (const bench of goal.benches) {
    const going = bench.items.filter(gone);
    if (!going.length) continue;
    holdOnBench(world, notes, goal.id, { bench: bench.id, items: bench.items.filter((item) => !gone(item)) });
    forgetRows(world, notes, bench.page, going);
    count += going.length;
  }
  for (const list of ["hand", "kept"] as const) {
    const going = goalItems(world, notes.library(world).library, goal.id)[list].filter(gone), { overview } = goalPages(world, goal.id);
    if (!going.length || !overview) continue;
    takeItems(world, notes, goal.id, { list, items: going });
    forgetRows(world, notes, overview, going);
    count += going.length;
  }
  return count;
}
const forgetRows = (world: World, notes: NotesPages, page: string, items: readonly BenchItem[]): void =>
  notes.forgetWords(world, page, items.flatMap((item) => [item.kind === "page" ? item.page : item.kind === "web" ? item.url : "", item.name ?? ""]));
