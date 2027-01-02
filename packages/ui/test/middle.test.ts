/** What is in the middle of an open goal (docs/design/desk.md §17.4): pressed, an item fills it; let go at a side or put
 * beside, there are two; a question opens beside what it is about and gives the place back; ‹ ›; "last"; a workbench is
 * the name of what is out; and what is stored on the device. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  arrived, asked, back, BLANK_WEB, benchOut, besideOf, browsed, canReplace, cleared, closed, middleScope, EMPTY, filled, forward, goesOnAt, hasRoom, inUse, isAnswer, isItem, entryOf, entriesOf, storeMiddle, storePlace, storedAs, storedBeside, storedInUse,
  storedChatAbout, BROWSED_MAX, laid, THREAD_ITEM, movedTo, NEW_CHAT, pairOf, placed, placeOn, placesMoved, readMiddle, remembered, rememberedTo, replaced, restored, setAside, stillThere, itemFrom, turned, using, usingSheet, webAt, type MiddleState,
  namedOf, webItem, wentTo, withBlank,
} from "../src/pages/goal/middle.ts";

const WEB = "https://leetcode.cn/problems/lru-cache/";
const WEB2 = "https://leetcode.cn/problems/two-sum/";
/** What the middle shows, left then right, and which is in use. */
const shows = (middle: MiddleState) => [middle.left?.page ?? null, middle.right?.page ?? null, middle.use];
const one = (item: string) => filled(EMPTY, item);
const two = (left: string, right: string) => placed(one(left), right);
/** The one of the two that shows `item`, closed. */
const close = (middle: MiddleState, item: string) => closed(middle, [middle.left, middle.right].find((sheet) => sheet?.page === item)!.key);
const all = () => true;

function storage(t: TestContext) {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k, v), removeItem: (k: string) => map.delete(k) } });
  t.after(() => Reflect.deleteProperty(globalThis, "localStorage"));
  return map;
}

test("pressed, an item always fills the middle: over one, over two, and when it was one of the two", () => {
  assert.deepEqual(shows(one("Plan")), ["Plan", null, "left"]);
  assert.deepEqual(shows(filled(one("Plan"), "Solutions")), ["Solutions", null, "left"]);
  const pair = two("Plan", "Solutions");
  assert.deepEqual(shows(filled(pair, "Interviews")), ["Interviews", null, "left"]);
  const alone = filled(pair, "Solutions");
  assert.deepEqual([shows(alone), alone.left!.key], [["Solutions", null, "left"], pair.right!.key], "in the sheet it was in: nothing is drawn anew");
  assert.equal(filled(alone, "Solutions"), alone);
  assert.deepEqual(shows(filled(two("Plan", WEB), WEB2)), [WEB2, null, "left"]);
  assert.deepEqual(shows(cleared(pair)), [null, null, "left"]);
  assert.equal(cleared(EMPTY), EMPTY);
});

test("let go at a side or put beside, it stands there and is in use; the one there stays in its sheet", () => {
  const plan = one("Plan"), right = placed(plan, "Solutions"), left = placed(plan, "Solutions", "left");
  assert.deepEqual([shows(right), shows(left)], [["Plan", "Solutions", "right"], ["Solutions", "Plan", "left"]]);
  assert.deepEqual([right.left!.key, left.right!.key], [plan.left!.key, plan.left!.key]);
  assert.deepEqual([inUse(left), besideOf(left), besideOf(plan)], ["Solutions", "Plan", null]);
  assert.deepEqual([shows(two(WEB, "talk:c1")), shows(two(WEB, WEB2))], [[WEB, "talk:c1", "right"], [WEB, WEB2, "right"]], "any two kinds, two web pages too");
  assert.deepEqual([hasRoom(one(WEB), WEB2), hasRoom(plan, "Plan"), hasRoom(right, "Interviews"), hasRoom(EMPTY, "Plan")], [true, false, false, false]);
});

test("with two out, one is let go in the place of either; never one twice", () => {
  const pair = two("Plan", WEB), next = replaced(pair, "right", "Solutions");
  assert.deepEqual([shows(next), next.right!.key], [["Plan", "Solutions", "right"], pair.right!.key]);
  assert.deepEqual([canReplace(pair, WEB2), canReplace(pair, WEB), canReplace(one("Plan"), "Solutions")], [true, false, false]);
  assert.deepEqual(shows(replaced(pair, "left", WEB2)), [WEB2, WEB, "left"]);
  assert.equal(replaced(pair, "left", WEB), pair);
});

test("closed, the other has the middle; a press in one brings it into use", () => {
  const pair = two("Plan", "Solutions");
  assert.deepEqual([shows(close(pair, "Plan")), shows(close(pair, "Solutions"))], [["Solutions", null, "left"], ["Plan", null, "left"]]);
  assert.equal(close(one("Plan"), "Plan").left!.page, "Plan", "a lone one is left, not closed");
  assert.deepEqual(shows(usingSheet(pair, pair.left!.key)), ["Plan", "Solutions", "left"]);
  assert.equal(using(pair, "right"), pair);
  assert.deepEqual(shows(setAside(pair, pair.right!.key)), ["Plan", null, "left"]);
  assert.equal(shows(setAside(one("Plan"), one("Plan").left!.key + 99))[0], "Plan");
});

test("a question opens beside what it is about, and gives back what gave way when it is closed", () => {
  const asking = asked(using(two("Solutions", WEB), "left"), "c1");
  assert.deepEqual(shows(asking), ["Solutions", "talk:c1", "right"]);
  assert.deepEqual([isAnswer(asking, "talk:c1"), pairOf(asking), goesOnAt(using(asking, "left")), goesOnAt(asking)], [true, ["Solutions", WEB], "c1", "c1"]);
  assert.deepEqual(shows(close(asking, "talk:c1")), ["Solutions", WEB, "left"]);
  // Asked at the right, it opens at the left; from one alone, nothing gave way.
  assert.deepEqual(shows(asked(two("Solutions", WEB), "c1")), ["talk:c1", WEB, "left"]);
  const alone = asked(one("Solutions"), "c1");
  assert.deepEqual([shows(alone), pairOf(alone), shows(close(alone, "talk:c1"))], [["Solutions", "talk:c1", "right"], null, ["Solutions", null, "left"]]);
  // Another question there takes the answer's place, and what gave way is still to come back.
  const again = asked(using(asking, "left"), "c2");
  assert.deepEqual([shows(again), shows(close(again, "talk:c2"))], [["Solutions", "talk:c2", "right"], ["Solutions", WEB, "left"]]);
  assert.equal(shows(asked(using(asking, "left"), "c1"))[2], "right", "the same one: only brought into use");
  // A row pressed meanwhile fills the middle, as ever.
  assert.deepEqual(shows(filled(asking, "Plan")), ["Plan", null, "left"]);
});

test("asked under a conversation it goes on there; under the main thread it stays the main thread; from the overview it fills", () => {
  const thread = one(THREAD_ITEM);
  assert.deepEqual([asked(thread, "c9"), goesOnAt(thread)], [thread, "main"]);
  const chat = two("Solutions", "talk:c1");
  assert.deepEqual(shows(asked(chat, "c2")), ["Solutions", "talk:c2", "right"], "a new one begun in its sheet");
  assert.equal(asked(chat, "c1"), chat);
  assert.deepEqual(shows(asked(EMPTY, "c1")), ["talk:c1", null, "left"]);
  assert.equal(goesOnAt(one("Solutions")), null);
});

test("another conversation chosen in a conversation's head turns that sheet, and an answer's place stays an answer's", () => {
  const asking = asked(using(two("Solutions", WEB), "left"), "c1"), next = turned(asking, asking.right!.key, "talk:c5");
  assert.deepEqual([shows(next), next.right!.key, isAnswer(next, "talk:c5")], [["Solutions", "talk:c5", "right"], asking.right!.key, true]);
  assert.deepEqual(shows(close(next, "talk:c5")), ["Solutions", WEB, "left"]);
  const main = turned(asking, asking.right!.key, THREAD_ITEM);
  assert.deepEqual([shows(main), isAnswer(main, THREAD_ITEM), pairOf(main)], [["Solutions", THREAD_ITEM, "right"], false, ["Solutions", THREAD_ITEM]]);
  assert.deepEqual(shows(turned(one("talk:c1"), 0, "talk:c2")), ["talk:c2", null, "left"]);
});

test("“last” is what was open last, one or two side by side; the main thread alone is none", () => {
  assert.deepEqual([one("Plan").last, filled(one("Plan"), "Solutions").last, one(THREAD_ITEM).last], [["Plan", null], ["Solutions", null], null]);
  const pair = two("Plan", "Solutions");
  assert.deepEqual([pair.last, cleared(pair).last, filled(pair, "Interviews").last], [["Plan", "Solutions"], ["Plan", "Solutions"], ["Interviews", null]]);
  assert.deepEqual([filled(pair, THREAD_ITEM).last, cleared(filled(pair, "Interviews")).last], [["Plan", "Solutions"], ["Interviews", null]], "the main thread has its own row");
  assert.deepEqual(two("Solutions", THREAD_ITEM).last, ["Solutions", THREAD_ITEM]);
  assert.deepEqual(asked(using(pair, "left"), "c1").last, ["Plan", "Solutions"], "a question asked there is not a pair");
  assert.deepEqual(asked(one("Plan"), "c1").last, ["Plan", null]);
});

test("a workbench is open whenever its two are what is out, left and right as they are; one in use before one archived", () => {
  const items = entriesOf(["Plan", WEB]), rows = [{ id: "old", archived: true, items }, { id: "a", archived: false, items }, { id: "b", archived: false, items: entriesOf(["Plan", "Solutions", WEB]) }];
  assert.equal(benchOut(two("Plan", WEB), rows)?.id, "a");
  assert.equal(benchOut(two(WEB, "Plan"), rows), null, "the other way round is another");
  assert.equal(benchOut(asked(using(two("Plan", WEB), "left"), "c1"), rows)?.id, "a", "a question over it leaves it open");
  assert.deepEqual([benchOut(one("Plan"), rows), benchOut(EMPTY, rows)], [null, null]);
  assert.equal(benchOut(two("Plan", WEB), [rows[0]])?.id, "old");
});

test("two opened together stand as they were; what is not there any more is left out", () => {
  assert.deepEqual(shows(laid(one("Interviews"), ["Plan", WEB], all)), ["Plan", WEB, "left"]);
  assert.deepEqual(shows(laid(EMPTY, ["Plan", "Solutions"], (page) => page !== "Plan")), ["Solutions", null, "left"]);
  assert.deepEqual(shows(laid(EMPTY, [WEB, WEB2], all)), [WEB, WEB2, "left"]);
  assert.equal(laid(EMPTY, ["Plan", null], () => false), EMPTY);
});

test("the address: one already out comes into use, anything else fills the middle, and none is the overview", () => {
  const pair = two("Plan", "Solutions");
  assert.deepEqual([shows(arrived(pair, "Plan")), shows(arrived(pair, "Interviews")), shows(arrived(pair, null))], [["Plan", "Solutions", "left"], ["Interviews", null, "left"], [null, null, "left"]]);
  assert.equal(arrived(pair, "Solutions"), pair);
});

test("‹ goes back to the view before, two and all, and › on again; a change of which is in use is no step", () => {
  const step = (was: MiddleState, change: (middle: MiddleState) => MiddleState) => remembered(was, change(was));
  const pair = step(step(EMPTY, (d) => filled(d, "Plan")), (d) => placed(d, "Solutions"));
  assert.equal(step(pair, (d) => using(d, "left")).past, pair.past);
  const away = step(using(pair, "left"), (d) => filled(d, "Interviews")), again = back(away);
  assert.deepEqual([shows(again), shows(forward(again)), shows(back(again)), shows(back(back(again)))], [["Plan", "Solutions", "left"], ["Interviews", null, "left"], ["Plan", null, "left"], [null, null, "left"]]);
  assert.equal(back(EMPTY), EMPTY);
  assert.equal(step(again, (d) => filled(d, "Mistakes")).ahead.length, 0);
});

test("a page renamed or moved is followed everywhere, with the pages under it; one deleted leaves, and a view of it is none to go back to", () => {
  const was = remembered(one("A/One"), asked(using(two("A/One", "B"), "left"), "c1")), now = movedTo(was, "A", "C");
  assert.deepEqual([shows(now), now.last, now.chat, now.past[0].left], [["C/One", "talk:c1", "right"], ["C/One", "B"], { id: "c1", about: "C/One", gave: "B" }, "C/One"]);
  assert.equal(movedTo(was, "D", "E"), was);
  const gone = stillThere(now, (page) => page !== "B");
  assert.deepEqual([shows(gone), gone.last, gone.chat], [["C/One", "talk:c1", "right"], ["C/One", null], { id: "c1", about: "C/One" }]);
  assert.deepEqual(shows(stillThere(now, () => false)), ["talk:c1", null, "left"]);
  assert.deepEqual(shows(stillThere(now, () => false, () => true)), shows(now), "one that may hold words stays, and says itself what became of its page");
  assert.equal(stillThere(now, all), now);
});

test("renamed elsewhere, what the middle remembers goes with it; what is out goes by itself, with its words", () => {
  const was = filled(two("Goals/A/Plan", "Goals/A/Notes"), "Goals/A/Loss"), seen = remembered(two("Goals/A/Plan", "Goals/A/Notes"), was);
  const now = rememberedTo(seen, "Goals/A", "Goals/B");
  assert.deepEqual(shows(now), ["Goals/A/Loss", null, "left"]);
  assert.deepEqual(shows(back(now)), ["Goals/B/Plan", "Goals/B/Notes", back(seen).use]);
  // On the overview nothing is out: "Last time" is still the two of before.
  assert.deepEqual(rememberedTo(cleared(two("Goals/A/Plan", "Goals/A/Notes")), "Goals/A/Notes", "Goals/A/Words").last, ["Goals/A/Plan", "Goals/A/Words"]);
  assert.equal(rememberedTo(seen, "Goals/C", "Goals/D"), seen);
});

test("a goal renamed while it was not open here has its two as they are called now", (t) => {
  storage(t);
  storeMiddle("g", two("Goals/A/Plan", WEB), "Goals/A");
  assert.deepEqual(shows(readMiddle("g", "Goals/B")), ["Goals/B/Plan", WEB, "right"]);
  assert.deepEqual(shows(readMiddle("g", "Goals/A")), ["Goals/A/Plan", WEB, "right"]);
});

test("where a web page was browsed to is remembered, for a few", () => {
  const at = browsed(one(WEB), WEB, `${WEB}solution`, "Solutions");
  assert.deepEqual([webAt(at, WEB), webAt(at, WEB2)], [`${WEB}solution`, WEB2]);
  assert.equal(browsed(at, WEB, `${WEB}solution`, "Solutions"), at);
  let many: MiddleState = EMPTY;
  for (let i = 0; i < BROWSED_MAX + 3; i++) many = browsed(many, `https://example.org/${i}`, "https://example.org/x", "x");
  assert.equal(Object.keys(many.web!).length, BROWSED_MAX);
});

test("an item as a list's entry, and back; an address with a blank in it is none", () => {
  for (const item of ["A/One", WEB, "talk:c1", THREAD_ITEM]) assert.equal(itemFrom(entryOf(item)!), item);
  assert.deepEqual([entryOf(THREAD_ITEM), entryOf("https://bad address")], [{ kind: "chat", id: "main" }, null]);
});

test("a web page is one however its address was written; a page is one whatever marks are in its name", () => {
  const typed = "https://example.org/a|b", item = webItem(typed);
  assert.deepEqual([item, webItem(item)], ["https://example.org/a%7Cb", item]);
  assert.deepEqual([isItem(entryOf(item)!, typed), isItem({ kind: "web", url: "https://EXAMPLE.org" }, "https://example.org/"), isItem(entryOf("A")!, "B")], [true, true, false]);
  assert.deepEqual(["Notes/C# basics", "a|b", "[draft]"].map((page) => itemFrom(entryOf(page)!)), ["Notes/C# basics", "a|b", "[draft]"]);
});

test("closed and opened again, the middle is as it was, without a word of it in the notes; what was stored oddly is read with care", (t) => {
  storage(t);
  const middle = browsed(asked(using(two("Plan", WEB), "left"), "c1"), WEB, `${WEB}x`, "X");
  assert.deepEqual(readMiddle("g"), EMPTY, "never open here");
  storeMiddle("g", middle);
  const stored = readMiddle("g");
  assert.deepEqual([shows(stored), stored.last, stored.chat, stored.web], [shows(middle), middle.last, middle.chat, middle.web]);
  assert.deepEqual([storedInUse("g"), storedBeside("g"), storedChatAbout("g"), storedChatAbout("none")], ["talk:c1", "Plan", "Plan", null]);
  assert.deepEqual(storedAs(restored(storedAs(middle))), storedAs(middle));
  // The conversation asked for is stored as `talk`, the key a device already has it under.
  assert.deepEqual([(storedAs(middle) as { talk?: unknown }).talk, "chat" in storedAs(middle)], [middle.chat, false]);
  assert.deepEqual(restored({ left: "Plan", right: "talk:c1", use: "right", talk: { id: "c1", about: "Plan" } }).chat, { id: "c1", about: "Plan" });
  for (const odd of [null, 3, "x", { left: 4, use: "up", last: ["", 2], web: { a: 1 }, talk: "c" }]) assert.deepEqual(storedAs(restored(odd)), storedAs(EMPTY));
  assert.deepEqual(shows(restored({ left: WEB, right: WEB2, use: "right" })), [WEB, WEB2, "right"]);
});

test("each page is read where it was in this goal, and follows its page", (t) => {
  storage(t);
  const at = (dy: number) => ({ top: { block: 2, print: null, dy } });
  storePlace("g", "A/One", at(10));
  placesMoved("g", "A", "B");
  assert.deepEqual([placeOn("g", "B/One"), placeOn("g", "A/One"), placeOn("h", "B/One")], [at(10), null, null]);
  localStorage.setItem(`zirma.desk.${middleScope("g")}.places`, JSON.stringify([["C", at(42)], ["D", 7], "x"]));
  assert.deepEqual([placeOn("g", "C"), placeOn("g", "D")], [at(42), null], "read with care");
});

test("a blank page of the browser goes beside the only one out, which stays in use; what is typed there takes its place", () => {
  const talk = one(THREAD_ITEM), blank = remembered(talk, withBlank(talk, false));
  assert.deepEqual(shows(blank), [THREAD_ITEM, BLANK_WEB, "left"], "the ask bar stays where it was");
  assert.equal(withBlank(blank, false), blank, "there is one of it");
  const typed = remembered(blank, wentTo(blank, blank.right!.key, WEB));
  assert.deepEqual([shows(typed), typed.right!.key], [[THREAD_ITEM, WEB, "right"], blank.right!.key]);
  // ‹ goes back to what was there before it, not to a blank page; nor does › go on to one.
  assert.deepEqual(shows(back(typed)), [THREAD_ITEM, null, "left"]);
  assert.deepEqual([shows(back(blank)), back(blank).ahead], [[THREAD_ITEM, null, "left"], []]);
  // An address that is out already is brought into use, and the blank page goes.
  const web = one(WEB), again = withBlank(web, false);
  assert.deepEqual(shows(wentTo(again, again.right!.key, WEB)), [WEB, null, "left"]);
});

test("a blank page is nothing yet: no part of two, not stored, not last time, and nothing is asked of it", (t) => {
  const from = one("Plan"), blank = withBlank(from, false);
  assert.deepEqual([pairOf(blank), blank.last, entryOf(BLANK_WEB), entriesOf(["Plan", BLANK_WEB]).length], [null, ["Plan", null], null, 1]);
  storage(t);
  storeMiddle("g1", blank);
  assert.deepEqual(shows(readMiddle("g1")), ["Plan", null, "left"]);
  // Where only one shows, or none is out, it is in use: the address says the overview, which does not put it away.
  for (const alone of [withBlank(from, true), withBlank(EMPTY, false), withBlank(two("Plan", "Solutions"), false)]) {
    assert.deepEqual([inUse(alone), namedOf(alone), goesOnAt(alone)], [BLANK_WEB, null, null]);
    assert.equal(arrived(alone, null), alone);
    assert.equal(cleared(alone).left, null, "the overview pressed does");
  }
  assert.deepEqual(shows(withBlank(two("Plan", "Solutions"), false)), [BLANK_WEB, null, "left"], "no room beside: it fills the middle");
  // Asked about the page, the answer takes the blank page's place, and gives nothing back when it is closed.
  const answer = asked(blank, "c1");
  assert.deepEqual([shows(answer), shows(close(answer, "talk:c1"))], [["Plan", "talk:c1", "right"], ["Plan", null, "left"]]);
  assert.deepEqual(stillThere(withBlank(from, false), () => true).right?.page, BLANK_WEB);
});

test("a conversation not begun yet has an address and is kept through a reload, but is no part of two, nor gone back to; what is asked there takes its place", (t) => {
  const from = one("Plan"), blank = remembered(from, filled(from, NEW_CHAT));
  assert.deepEqual([shows(blank), inUse(blank), namedOf(blank)], [[NEW_CHAT, null, "left"], NEW_CHAT, NEW_CHAT]);
  assert.deepEqual([goesOnAt(blank), pairOf(blank), entryOf(NEW_CHAT)], [null, null, null], "there is nothing to go on with");
  storage(t);
  storeMiddle("g1", blank);
  assert.deepEqual(shows(readMiddle("g1")), [NEW_CHAT, null, "left"]);
  const begun = remembered(blank, asked(blank, "c1"));
  assert.deepEqual([shows(begun), begun.left!.key], [["talk:c1", null, "left"], blank.left!.key], "in the sheet it was in");
  assert.deepEqual(shows(back(begun)), ["Plan", null, "left"], "‹ goes back to what was there before it");
  assert.deepEqual(back(blank).ahead, []);
  // From a conversation's own head it turns that sheet; the main thread beside it stays.
  const pair = two(THREAD_ITEM, "talk:c1"), beside = turned(pair, pair.right!.key, NEW_CHAT);
  assert.deepEqual(shows(asked(beside, "c2")), [THREAD_ITEM, "talk:c2", "right"]);
});
