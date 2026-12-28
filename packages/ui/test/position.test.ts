/** Whether a list from the home node has something yet is told by its log (src/position.ts), not by the clock. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { has, positions } from "../src/position.ts";

test("a list has what was done once it was read from that far in the log, however long it took", () => {
  let now = 1000;
  const clock = () => now, position = positions(clock);
  position.told(7);
  const done = position.now();
  assert.equal(has(6, done, clock), false);
  now += 60 * 60_000;
  assert.equal(has(6, done, clock), false, "an hour later the same list still lacks it");
  assert.equal(has(undefined, done, clock), false, "no list has come at all");
  assert.equal(has(7, done, clock), true);
  assert.equal(has(12, done, clock), true);
});

test("a position is the furthest told, and one taken before stays what it was", () => {
  const position = positions(() => 0);
  assert.equal(has(0, position.now()), true, "nothing done here yet: any list has it");
  position.told(7);
  const first = position.now();
  position.told(9);
  position.told(8);
  assert.equal(position.now().seq, 9, "an answer that comes late takes nothing back");
  assert.equal(first.seq, 7);
});

test("a home node that does not say how far it was gets a few seconds", () => {
  let now = 1000;
  const clock = () => now, position = positions(clock);
  position.told(undefined);
  const done = position.now();
  assert.equal(has(99, done, clock), false);
  now += 4999;
  assert.equal(has(99, done, clock), false);
  now += 1;
  assert.equal(has(99, done, clock), true);
  assert.equal(has(undefined, done, clock), false);
});
