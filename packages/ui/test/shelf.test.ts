/** The shelf (docs/design/desk.md §17.1): its rows and where a folder goes among them, and the views "Recent" goes back to.
 * (Its search: e2e/goal-shelf-side.e2e.mjs.) */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { GoalBench, GoalSummary } from "@zirma/module-goals/types";
import { ARCHIVED, goalPlace } from "../src/modules.ts";
import { visited } from "../src/pages/goal/benches.ts";
import { NEW_CHAT, THREAD_ITEM } from "../src/pages/goal/middle.ts";
import { recentViews } from "../src/pages/goal/recent.ts";
import { groupOf, orderOf, rowsOf, sameRows, withMoved } from "../src/pages/goal/shelfRows.ts";

const goal = (id: string, over: Partial<GoalSummary> = {}): GoalSummary => ({
  id, name: id.toUpperCase(), folder: `Goals/${id}`, page: `Goals/${id}/Goal`, overview: null, sentence: "", deadline: null, state: "active", group: null, hue: "blue", benches: [], ...over,
} as GoalSummary);
const bench = (id: string, name: string, items: GoalBench["items"], archived = false): GoalBench => ({ id, page: `Goals/x/${name}`, name, items, archived } as GoalBench);

function storage(t: TestContext) {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k, v), removeItem: (k: string) => map.delete(k) } });
  t.after(() => Reflect.deleteProperty(globalThis, "localStorage"));
  return (key: string, value: unknown) => map.set(key, JSON.stringify(value));
}

test("the rows: the ones in no group first, then each group, an empty one too; those put away in none", () => {
  const goals = [goal("a", { group: "Study" }), goal("b"), goal("c", { group: "Study", state: "archived" }), goal("d", { group: "Study" })];
  assert.deepEqual(rowsOf(goals, ["Doing", "Study"]), [{ group: null, ids: ["b"] }, { group: "Doing", ids: [] }, { group: "Study", ids: ["a", "d"] }]);
  assert.deepEqual(rowsOf(goals.slice(0, 1), ["Study"]), [{ group: "Study", ids: ["a"] }], "no row for no group while every folder has one");
  assert.deepEqual(rowsOf([], []), [{ group: null, ids: [] }], "one row, for the place of a new one");
});

test("a folder put somewhere: in its row, in another group, in none, at the end; a row for none comes and goes with what is in it", () => {
  const rows = rowsOf([goal("a", { group: "Study" }), goal("b", { group: "Study" }), goal("c", { group: "Doing" })], ["Study", "Doing"]);
  assert.deepEqual(orderOf(rows), ["a", "b", "c"]);
  assert.deepEqual(withMoved(rows, "a", "Study", 1), [{ group: "Study", ids: ["b", "a"] }, { group: "Doing", ids: ["c"] }]);
  assert.deepEqual(withMoved(rows, "c", "Study", 1), [{ group: "Study", ids: ["a", "c", "b"] }, { group: "Doing", ids: [] }]);
  assert.deepEqual(withMoved(rows, "a", "Doing"), [{ group: "Study", ids: ["b"] }, { group: "Doing", ids: ["c", "a"] }]);
  const out = withMoved(rows, "b", null, 0);
  assert.deepEqual(out, [{ group: null, ids: ["b"] }, { group: "Study", ids: ["a"] }, { group: "Doing", ids: ["c"] }]);
  assert.deepEqual([groupOf(out, "b"), groupOf(out, "a"), groupOf(out, "none")], [null, "Study", null]);
  assert.ok(sameRows(withMoved(out, "b", "Study", 1), rows), "and back");
});

test("the page of those put away has an address, which no goal's is", () => {
  assert.deepEqual([goalPlace(ARCHIVED).archived, goalPlace(ARCHIVED).goal, goalPlace("new").archived, goalPlace("gabc").archived], [true, null, undefined, undefined]);
});

test("“Recent”: a workbench by its name, and what is open in a goal with none; not the same two twice, nor what is gone, nor a goal put away", (t) => {
  const put = storage(t);
  const page = (name: string) => ({ kind: "page" as const, page: name });
  const a = goal("a", { benches: [bench("one", "Proofs", [page("A"), page("B")]), bench("old", "Old", [page("A"), page("C")], true)] }), b = goal("b"), c = goal("c", { state: "archived" });
  const has = (name: string) => ["A", "B", "C"].includes(name);
  const seen = () => recentViews([a, b, c], has).map((view) => [view.goal.id, view.bench?.name ?? null, view.items, view.address]);

  assert.deepEqual(seen(), [], "nothing was open");
  put("zirma.desk.a/now", { left: "A", right: "B", use: "left", last: ["A", "B"] });
  put("zirma.desk.b/now", { left: null, right: null, use: "left", last: ["C", "https://example.com/"] });
  visited("c", null); visited("a", "old"); visited("a", "gone"); visited("b", null); visited("a", "one");
  assert.deepEqual(seen(), [["a", "Proofs", ["A", "B"], "a/d/one"], ["b", null, ["C", "https://example.com/"], "b/d"]]);
  // The goal's own latest is that workbench's two: once is enough. Another two with no name are a view of their own.
  visited("a", null);
  assert.deepEqual(seen().map(([id, name]) => [id, name]), [["a", "Proofs"], ["b", null]]);
  put("zirma.desk.a/now", { left: "C", right: "Gone", use: "left", last: ["C", "Gone"] });
  assert.deepEqual(seen()[0], ["a", null, ["C"], "a/d"], "what is no longer there is left out");
  put("zirma.desk.b/now", { left: "Gone", right: null, use: "left", last: ["Gone", null] });
  assert.deepEqual(seen().map(([id, name]) => [id, name]), [["a", null], ["a", "Proofs"]]);
  put("zirma.desk.b/now", { left: THREAD_ITEM, right: null, use: "left", last: null });
  assert.deepEqual(seen().at(-1), ["b", null, [THREAD_ITEM], "b/d"], "the main thread is a view too");
  put("zirma.desk.b/now", { left: NEW_CHAT, right: null, use: "left", last: ["C", null] });
  assert.deepEqual(seen().at(-1), ["b", null, ["C"], "b/d"], "a conversation not begun is none: what was open last is");
  assert.equal(recentViews([a, b, c], has, 1).length, 1);
});
