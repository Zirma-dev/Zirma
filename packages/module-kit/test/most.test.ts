/** `most`: as much of a list, from its start, as fits. What a job's request to a run is kept within its limit by. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { most } from "../src/index.ts";

test("as many from the start as fit, whatever number that is", () => {
  const list = Array.from({ length: 9 }, (_, index) => index);
  for (let room = 0; room <= 12; room++) assert.deepEqual(most(list, (some) => some.length <= room), list.slice(0, room), `room for ${room}`);
  assert.deepEqual(most([], () => false), []);
});

test("a long list is not tried one by one", () => {
  let asked = 0;
  assert.equal(most(Array.from({ length: 10_000 }), (some) => { asked += 1; return some.length <= 4321; }).length, 4321);
  assert.ok(asked < 20, `asked ${asked} times`);
});
