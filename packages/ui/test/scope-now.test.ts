import assert from "node:assert/strict";
import { test } from "node:test";
import { scopeNow } from "../src/workspace/scopeNow.ts";

const pages = (title: string) => ({ view: "note.list", scope: { title, pages: [title] } });
const turn = (minute: number, more: { context?: ReturnType<typeof pages>; automationId?: string } = {}) =>
  ({ conversationId: "c", createdAt: `2026-11-19T08:${String(minute).padStart(2, "0")}:00.000Z`, context: more.context ?? null, automationId: more.automationId ?? null });

test("a conversation is about the pages of its latest turn that had some, in whatever order the turns come", () => {
  const runs = [turn(3), turn(2, { context: pages("Two") }), turn(1, { context: pages("One") })];
  assert.equal(scopeNow(runs, "c")?.title, "Two");
  assert.equal(scopeNow([...runs].reverse(), "c")?.title, "Two");
  assert.equal(scopeNow(runs, "another"), null);
  assert.equal(scopeNow(runs, null), null);
});

test("an automation's firing leaves the pages of the questions before it behind", () => {
  const asked = [turn(1, { automationId: "brief" }), turn(2, { context: pages("Two") })];
  assert.equal(scopeNow(asked, "c")?.title, "Two", "still the user's while no newer firing has come");
  assert.equal(scopeNow([...asked, turn(3, { automationId: "brief" })], "c"), null);
  assert.equal(scopeNow([...asked, turn(3, { automationId: "brief", context: pages("Two") })], "c"), null, "one recorded with them by mistake hands them on to nobody");
  assert.equal(scopeNow([...asked, turn(3, { automationId: "brief" }), turn(4, { context: pages("Four") })], "c")?.title, "Four");
});
