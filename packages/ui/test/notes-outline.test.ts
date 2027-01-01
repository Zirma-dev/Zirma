/** The headings of a long page (outline.ts): how deep each stands, which one is being read, and how many lines stand for
 * them beside the page. What is read from the page itself is in e2e/notes-outline.e2e.mjs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { depths, linesIn, reading } from "../src/pages/note/outline.ts";

test("a page's headings are as deep as the levels it uses, counted from one without gaps, three at most", () => {
  assert.deepEqual(depths([1, 2, 3, 2, 1]), [1, 2, 3, 2, 1]);
  assert.deepEqual(depths([2, 3, 3, 2]), [1, 2, 2, 1], "a page that starts at ##");
  assert.deepEqual(depths([1, 4, 1]), [1, 2, 1], "a level left out");
  assert.deepEqual(depths([1, 2, 3, 4, 6]), [1, 2, 3, 3, 3]);
  assert.deepEqual(depths([]), []);
});

test("the heading being read is the last one at the top of the page; at the page's end, the last of all", () => {
  assert.equal(reading([120, 400, 900], false), -1, "still above the first");
  assert.equal(reading([-300, 30, 400], false), 1);
  assert.equal(reading([-900, -400, 65], false), 1, "the next one is near, not there yet");
  assert.equal(reading([-900, -400, 300], true), 2);
  assert.equal(reading([], true), -1);
});

test("the lines stand ten apart, closer when there are many, and the lowest levels go before they touch", () => {
  assert.deepEqual(linesIn([1, 2, 2, 3], 800), { deepest: 3, gap: 10 });
  const book = Array.from({ length: 12 }, () => [1, 2, 2, 2]).flat();
  assert.deepEqual(linesIn(book, 700), { deepest: 3, gap: 8 });
  assert.deepEqual(linesIn(book, 400), { deepest: 1, gap: 10 }, "chapters only");
  const long = linesIn(Array.from({ length: 100 }, () => 1), 600);
  assert.ok(long.gap * 100 <= 600 * .6, `a hundred of the first level still fit (${long.gap})`);
});
