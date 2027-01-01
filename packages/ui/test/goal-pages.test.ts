/** The pages of goals are reached from the goal, not from the notes (docs/design/desk.md §17.1):
 * which pages the notes' lists leave out, and where a page of a goal opens. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GoalSummary } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import { coverPages, itemAddress, mainAbout, pageAt, isWeb, THREAD_ITEM, goalAt, goalOf, pagesOfGoals, goalPlace } from "../src/modules.ts";
import { NEW_CHAT } from "../src/pages/goal/middle.ts";
import { atTodo } from "../src/noteItem.ts";
import { hostOf } from "../src/pages/goal/where.ts";

const page = (id: string, file = true): NotePage => ({
  id, title: id.split("/").pop()!, parent: id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null, file, zirma: false, icon: null, first: "", mtime: 0, created: 0,
});
const goal = (id: string, folder: string, overview: string | null = `${folder}/Overview`): GoalSummary => ({
  id, name: folder.split("/").pop()!, folder, page: `${folder}/Goal`, overview, sentence: "", deadline: null, pace: null, state: "active", hue: "blue", benches: [],
});
const state = (goals: GoalSummary[], pages: NotePage[]) => ({ modules: { goal: { goals, templates: { list: [], custom: false } }, note: { pages } } });
const GOALS = [goal("g1", "Goals/Job"), goal("g2", "Goals/LeetCode", null)];

test("the notes leave out every page of a goal's folder, and the category that only holds goals", () => {
  const pages = [
    page("Goals", false), page("Goals/Job", false), page("Goals/Job/Overview"), page("Goals/Job/Plan"), page("Goals/Job/Sources", false), page("Goals/Job/Sources/Interviews"),
    page("Goals/LeetCode", false), page("Goals/LeetCode/Problems"), page("Reading"), page("Coffee", false), page("Coffee/Workbench"),
  ];
  const app = state(GOALS, pages);
  const ofGoals = pagesOfGoals(app);
  assert.deepEqual([...ofGoals.hidden].sort(), ["Goals", "Goals/LeetCode", "Goals/LeetCode/Problems", "Goals/Job", "Goals/Job/Overview", "Goals/Job/Plan", "Goals/Job/Sources", "Goals/Job/Sources/Interviews"].sort());
  // What is left is the notes' own: a page of that name elsewhere is a page like any other.
  assert.deepEqual(pages.filter((one) => !ofGoals.hidden.has(one.id)).map((one) => one.id), ["Reading", "Coffee", "Coffee/Workbench"]);
  // The covers are the folders' workbenches alone; a search leaves only those out.
  assert.deepEqual([...ofGoals.covers], ["Goals/Job/Overview"]);
  // Read once for the same pair of snapshots.
  assert.equal(coverPages(app), ofGoals.covers);
  assert.equal(pagesOfGoals(app), ofGoals);
});

test("the category stays listed while it holds something that is no goal's, or is a page itself", () => {
  // A page put under Goals by hand, in no goal's folder: the category is listed for it, the goals in it are not.
  const loose = pagesOfGoals(state(GOALS, [page("Goals", false), page("Goals/Job", false), page("Goals/Job/Plan"), page("Goals/Jotted")]));
  assert.deepEqual([...loose.hidden].sort(), ["Goals/Job", "Goals/Job/Plan"].sort());
  // A folder there that no goal has (deleted from the list, kept on disk) is the notes' own too.
  const kept = pagesOfGoals(state(GOALS, [page("Goals", false), page("Goals/Job", false), page("Goals/Old", false), page("Goals/Old/Page")]));
  assert.equal(kept.hidden.has("Goals"), false);
  // The category written as a page (Goals.md) is a page of the user's.
  const written = pagesOfGoals(state(GOALS, [page("Goals"), page("Goals/Job", false), page("Goals/Job/Plan")]));
  assert.equal(written.hidden.has("Goals"), false);
  // A goal whose folder is at the top of the notes has no category to hide.
  const top = pagesOfGoals(state([goal("g3", "Running")], [page("Running", false), page("Running/Plan"), page("Reading")]));
  assert.deepEqual([...top.hidden].sort(), ["Running", "Running/Plan"].sort());
});

test("with no goals, or nothing sent yet, the notes list every page", () => {
  const pages = [page("Goals", false), page("Goals/Job/Plan")];
  assert.equal(pagesOfGoals(state([], pages)).hidden.size, 0);
  assert.equal(pagesOfGoals({ modules: { goal: { goals: GOALS } } }).hidden.size, 0);
  assert.equal(pagesOfGoals(null).hidden.size, 0);
});

test("a page of a goal opens in the goal's place: its folder and its overview at the goal itself, any other as a page of the folder", () => {
  const app = state(GOALS, []);
  assert.deepEqual(goalOf(app, "Goals/Job"), { id: "g1", name: "Job", address: "g1" });
  assert.deepEqual(goalOf(app, "Goals/Job/Overview"), { id: "g1", name: "Job", address: "g1" });
  assert.deepEqual(goalOf(app, "Goals/Job/Plan"), { id: "g1", name: "Job", address: "g1/p/Plan" });
  assert.deepEqual(goalOf(app, "Goals/Job/Sources/Interviews"), { id: "g1", name: "Job", address: "g1/p/Sources/Interviews" });
  // A to-do on the page keeps its place in the address.
  assert.equal(goalOf(app, "Goals/LeetCode/Problems#3f2a9c01b7d4e5f6:0")?.address, "g2/p/Problems#3f2a9c01b7d4e5f6:0");
  // A `#` in a page's name, given it elsewhere, is part of the name.
  assert.equal(goalOf(app, "Goals/LeetCode/C# notes")?.address, "g2/p/C# notes");
  // A page made a moment ago, which no list has yet, is placed by its folder alone.
  assert.equal(goalOf(app, "Goals/LeetCode/Just made")?.address, "g2/p/Just made");
  // The notes' own pages, the category, a folder whose name only starts the same: no goal's.
  for (const own of ["Reading", "Goals", "Goals/Job matters", "Coffee/Workbench"]) assert.equal(goalOf(app, own), null, own);
  assert.equal(goalOf(null, "Goals/Job/Plan"), null);
});

test("an address of the goals page is read back: the folders, a goal's overview, what was open in it last and a page in it", () => {
  const none = { page: null, note: null, old: null };
  assert.deepEqual(goalPlace(null), { goal: null, fresh: false, ...none, open: false });
  assert.deepEqual(goalPlace("new"), { goal: null, fresh: true, ...none, open: false });
  // The goal's id alone is its overview; `d` what was open in it last.
  assert.deepEqual(goalPlace("g1"), { goal: "g1", fresh: false, ...none, open: false });
  assert.deepEqual(goalPlace("g1/d"), { goal: "g1", fresh: false, ...none, open: true });
  assert.deepEqual(goalPlace("g1/p/Sources/Interviews#3f2a9c01b7d4e5f6:0"), { goal: "g1", fresh: false, page: "Sources/Interviews#3f2a9c01b7d4e5f6:0", note: null, old: null, open: true });
  assert.deepEqual(goalPlace("g1/p/"), { goal: "g1", fresh: false, ...none, open: true });
  // A page of the notes from outside the folder, in use in the goal's middle.
  assert.deepEqual(goalPlace("g1/n/Reading/Chapter 1"), { goal: "g1", fresh: false, page: null, note: "Reading/Chapter 1", old: null, open: true });
  assert.deepEqual(goalPlace("g1/n/"), { goal: "g1", fresh: false, ...none, open: true });
  // Addresses from before the folders still name the goal, on its overview.
  assert.deepEqual([goalPlace("g1/desk").old, goalPlace("g1/picture").old, goalPlace("g1/route").old], [null, "picture", "route"]);
  assert.deepEqual([goalPlace("g1/desk").open, goalPlace("g1/picture").open, goalPlace("g1/dd").open], [false, false, false]);
  // What `goalOf` writes for a page is read back as that page.
  const app = state(GOALS, []);
  for (const id of ["Goals/Job/Plan", "Goals/Job/Sources/Interviews", "Goals/LeetCode/Problems"]) {
    const at = goalAt(app, goalOf(app, id)!.address);
    assert.equal(at?.page?.id, id);
  }
});

test("what a question at an address is about: the goal, and the page of the notes in the middle", () => {
  const pages = [page("Goals/Job", false), page("Goals/Job/Overview"), page("Goals/Job/Plan"), page("Goals/Job/Sources", false), page("Goals/Job/Sources/Workbench"), page("Goals/LeetCode", false), page("Goals/LeetCode/Problems"), page("Coffee/Workbench")];
  const app = state(GOALS, pages);
  // On its overview, and with nothing in the middle, it is the goal's own file: what is begun there, in the panel say, is
  // a conversation of its own. Only the bar that goes on with the main thread says the overview.
  assert.deepEqual(goalAt(app, "g1"), { goal: GOALS[0], page: { id: "Goals/Job/Goal", title: "Job" } });
  assert.deepEqual(goalAt(app, "g1/d"), { goal: GOALS[0], page: { id: "Goals/Job/Goal", title: "Job" } });
  assert.deepEqual(mainAbout(GOALS[0], pages), { id: "Goals/Job/Overview", title: "Overview" });
  // One of its pages, with or without a to-do named on it; a page inside a page.
  assert.deepEqual(goalAt(app, "g1/p/Plan")?.page, { id: "Goals/Job/Plan", title: "Plan" });
  assert.deepEqual(goalAt(app, "g1/p/Plan#3f2a9c01b7d4e5f6:0")?.page, { id: "Goals/Job/Plan", title: "Plan" });
  assert.deepEqual(goalAt(app, "g1/p/Sources/Workbench")?.page, { id: "Goals/Job/Sources/Workbench", title: "Workbench" });
  // A page made a moment ago, which no list has yet, by its path.
  assert.deepEqual(goalAt(app, "g2/p/Just made")?.page, { id: "Goals/LeetCode/Just made", title: "Just made" });
  // A folder with no overview yet has none to tell the main thread by.
  assert.equal(mainAbout(GOALS[1], pages), null);
  // An older address names the goal.
  assert.equal(goalAt(app, "g1/picture")?.page.id, "Goals/Job/Goal");
  // The folders themselves, the card for a new one, a goal that is gone, nothing sent yet.
  for (const none of [null, "new", "g9", "g9/p/Plan"]) assert.equal(goalAt(app, none), null, String(none));
  assert.equal(goalAt(null, "g1"), null);
});

test("an address names the page in use: one of the folder's by its path there, any other by its whole path", () => {
  const [job] = GOALS;
  // Nothing named: what was open last, not the goal's overview.
  assert.equal(itemAddress(job, null), "g1/d");
  assert.equal(itemAddress(job, "Goals/Job"), "g1/d");
  assert.equal(itemAddress(job, "Goals/Job/Sources/Interviews"), "g1/p/Sources/Interviews");
  assert.equal(itemAddress(job, "Reading/Chapter 1"), "g1/n/Reading/Chapter 1");
  // A folder whose name another's begins with is not that folder.
  assert.equal(itemAddress(job, "Goals/Job letters/Draft"), "g1/n/Goals/Job letters/Draft");
  // Read back: the page's id, without the to-do the address may point at.
  for (const id of ["Goals/Job/Sources/Interviews", "Reading/Chapter 1"]) assert.equal(pageAt(job, goalPlace(itemAddress(job, id))), id);
  assert.equal(pageAt(job, goalPlace("g1/p/Plan#3f2a9c01b7d4e5f6:0")), "Goals/Job/Plan");
  assert.equal(pageAt(job, goalPlace("g1")), null);
  assert.equal(pageAt(job, goalPlace("g1/d")), null);
  // Zirma is told which page that is, wherever it lives.
  const app = state(GOALS, [page("Reading", false), page("Reading/Chapter 1")]);
  assert.deepEqual(goalAt(app, "g1/n/Reading/Chapter 1")?.page, { id: "Reading/Chapter 1", title: "Chapter 1" });
});

test("a web page in use is named by the address it was opened at, whole; what is asked there is about the goal's own file, not its main thread's (desk.md §17.3)", () => {
  const [job] = GOALS;
  const url = "https://problems.example.com/p/146?tab=desc#top";
  assert.equal(isWeb(url), true);
  assert.equal(isWeb("Goals/Job/Plan"), false);
  assert.equal(isWeb("http-notes/page"), false);
  const address = itemAddress(job, url);
  assert.equal(address, `g1/w/${url}`);
  // Read back whole: the part after # is the page's, not a to-do on a page.
  assert.equal(goalPlace(address).web, url);
  assert.equal(pageAt(job, goalPlace(address)), null);
  // What is not a web address after w/ names nothing.
  assert.equal(goalPlace("g1/w/Plan").web, undefined);
  const app = state(GOALS, [page("Goals/Job/Overview")]);
  assert.deepEqual(goalAt(app, address)?.page, { id: "Goals/Job/Goal", title: "Job" });
});

test("a conversation in use is named by its id, and is told as a web page is; the main thread and a new one have addresses of their own (desk.md §17.3)", () => {
  const [job] = GOALS;
  const address = itemAddress(job, "talk:c-12");
  assert.equal(address, "g1/t/c-12");
  assert.deepEqual([goalPlace(address).chat, goalPlace(address).open, pageAt(job, goalPlace(address))], ["talk:c-12", true, null]);
  assert.equal(goalPlace("g1/t/").chat, undefined);
  const app = state(GOALS, [page("Goals/Job/Overview")]);
  assert.equal(goalAt(app, address)?.page?.id, "Goals/Job/Goal");
  const main = itemAddress(job, THREAD_ITEM);
  assert.equal(main, "g1/t/main");
  assert.equal(goalPlace(main).chat, THREAD_ITEM);
  assert.equal(goalAt(app, main)?.page.id, "Goals/Job/Goal");
  assert.deepEqual([itemAddress(job, NEW_CHAT), goalPlace("g1/t/new").chat, goalAt(app, "g1/t/new")?.page.id], ["g1/t/new", NEW_CHAT, "Goals/Job/Goal"]);
});

test("a workbench's page is listed nowhere and leads to that workbench; a page the user keeps beside it is a page", () => {
  const goals = [{ ...goal("g1", "Goals/Job"), benches: [{ id: "b1", name: "Applying", archived: false, items: [], page: "Goals/Job/Overview/Applying" }] }];
  const now = state(goals, [page("Goals/Job", false), page("Goals/Job/Overview"), page("Goals/Job/Overview/Applying"), page("Goals/Job/Overview/Jotted")]);
  assert.deepEqual([...pagesOfGoals(now).covers].sort(), ["Goals/Job/Overview", "Goals/Job/Overview/Applying"]);
  assert.equal(pagesOfGoals(now).hidden.has("Goals/Job/Overview/Jotted"), true);
  assert.equal(goalOf(now, "Goals/Job/Overview/Applying")?.address, "g1/d/b1");
  assert.equal(goalOf(now, "Goals/Job/Overview/Jotted")?.address, "g1/p/Overview/Jotted");
});

test("on a workbench Zirma is told the page in use, whichever way the address names it; an address that names no page, the goal's own file (desk.md §17.3)", () => {
  const bench = { id: "b1", name: "Applying", archived: false, items: [], page: "Goals/Job/Overview/Applying" };
  const pages = [page("Goals/Job/Overview"), page("Goals/Job/Overview/Applying"), page("Goals/Job/Plan")];
  const now = state([{ ...goal("g1", "Goals/Job"), benches: [bench] }], pages), told = (address: string) => goalAt(now, address)?.page?.id;
  assert.equal(told("g1/d/b1/p/Plan"), "Goals/Job/Plan");
  // (Of the last ones, what is in use has not been written into the address yet, or the workbench is not there.)
  for (const address of ["g1/d/b1/w/https://example.org", "g1/d/b1/t/c-12", "g1/d/b1/t/main", "g1", "g1/d", "g1/d/b1", "g1/d/gone"]) assert.equal(told(address), "Goals/Job/Goal", address);
});

test("a site is named by its host", () => {
  assert.equal(hostOf("https://www.leetcode.com/problemset/"), "leetcode.com");
  assert.equal(hostOf("not an address"), "not an address");
});

test("an address of a page ends in a to-do only where it has the shape of one: any other # is in the page's name", () => {
  const key = "3f2a9c01b7d4e5f6:2";
  assert.deepEqual(atTodo("Study/Plan"), { page: "Study/Plan", todo: null });
  assert.deepEqual(atTodo(`Study/Plan#${key}`), { page: "Study/Plan", todo: key });
  assert.deepEqual(atTodo("Study/C# notes"), { page: "Study/C# notes", todo: null });
  assert.deepEqual(atTodo(`Study/C# notes#${key}`), { page: "Study/C# notes", todo: key });
  assert.deepEqual(atTodo("Study/C#"), { page: "Study/C#", todo: null });
  assert.equal(pageAt(GOALS[0], goalPlace(itemAddress(GOALS[0], "Goals/Job/C# notes"))), "Goals/Job/C# notes");
});
