/** The groups a goal's links are in (docs/design/desk.md §17.1, §17.7): what a device shows at once is what the home node
 * then has, whatever is done to them and in whatever order. The library is a temporary folder of a made-up goal. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld } from "@zirma/core";
import { invokeOp, Refused, runQuery } from "@zirma/module-kit";
import { createGoalsModule, type BenchItem, type GoalItems } from "@zirma/module-goals";
import { createNotesModule } from "@zirma/module-notes";
import { listsAfter, NO_LISTS, type Done } from "../src/pages/goal/benchBook.ts";

const LINKS: BenchItem[] = ["a", "b", "c", "d", "e"].map((one) => ({ kind: "web", url: `https://${one}.example.org` })), NAMES = ["One", "Two", "Three"];
/** What is shown: the links in none, then each group with its own, and what is at hand. */
const shown = ({ kept, hand, groups = [] }: GoalItems) => {
  const of = (list: readonly BenchItem[]) => list.map((one) => (one.kind === "web" ? one.url : one.kind));
  return { free: of(kept.filter((one) => one.group === undefined)), groups: groups.map((name) => [name, of(kept.filter((one) => one.group === name))]), hand: of(hand), all: kept.length };
};
/** The same numbers every time, from a start: each the one before it times a constant, modulo a prime. */
function numbers(seed: number) {
  let at = seed * 7919;
  return (under: number) => { at = (at * 48271) % 2147483647; return at % under; };
}

test("links put in groups, moved about, let go and brought back: the screen and the home node say the same after each", (t) => {
  for (let seed = 1; seed <= 6; seed++) {
    // A library for each: with every goal in one, each change would read them all.
    const root = mkdtempSync(join(tmpdir(), "zirma-link-groups-test-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const notes = createNotesModule({ defaultRoot: root }), goals = createGoalsModule({ notes });
    const world = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...goals.migrations]);
    let sent = 0;
    const send = (op: string, input: unknown) => invokeOp(world, [notes, goals], { op, requestId: `r${++sent}`, input }).result as { id: string };
    const next = numbers(seed), one = <T>(list: readonly T[]) => list[next(list.length)]!, some = () => LINKS.filter(() => next(3) === 0);
    const { id } = send("goal.create", { name: "Learn to draw" }), folder = "Goals/Learn to draw", did: Done[] = [];
    const held = () => runQuery([goals], world, "goal.items", { id }) as GoalItems;
    let here: GoalItems = NO_LISTS;
    for (let step = 0; step < 40; step++) {
      const before = next(3) === 0 ? { before: one(LINKS) } : {}, group = next(2) ? { group: one(NAMES) } : {}, items = some();
      const done: Done = one<() => Done>([
        () => ({ op: "goal.list_add", list: "kept", items, ...before, ...group }),
        () => ({ op: "goal.list_add", list: "hand", items, ...before }),
        () => ({ op: "goal.list_take", list: one(["kept", "hand"] as const), items: [one(LINKS)] }),
        () => ({ op: "goal.link_place", items: [one(LINKS)], ...before, ...group }),
        () => ({ op: "goal.link_place", items, ...group }),
        () => ({ op: "goal.link_group_make", name: one(NAMES), items, ...(next(2) ? { at: next(3) } : {}) }),
        () => ({ op: "goal.link_group_rename", name: one(NAMES), to: one(NAMES) }),
        () => ({ op: "goal.link_group_order", names: NAMES.toSorted(() => next(3) - 1) }),
        () => ({ op: "goal.link_group_remove", name: one(NAMES) }),
      ])();
      if ("items" in done && !done.items.length && done.op !== "goal.link_group_make") continue;
      const { op, ...input } = done;
      did.push(done);
      try { send(op, { id, ...input }); } catch (error) {
        // A name that is taken: the home node refuses it, and what was shown is let go.
        if (done.op === "goal.link_group_rename" && error instanceof Refused && error.code === "invalid") { did.pop(); continue; }
        throw error;
      }
      here = listsAfter(here, done, folder);
      assert.deepEqual(shown(here), shown(held()), `seed ${seed}, after ${JSON.stringify(did, null, 1)}`);
    }
  }
});
