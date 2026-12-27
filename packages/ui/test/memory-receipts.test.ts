/** The receipts about facts (docs/design/memory.md 4.3): which recorded events are drawn as a line that can be
 * answered, and which records of the same write are left out of the list. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CoreEvent } from "@zirma/protocol";
import { setLocale } from "@zirma/words/dict";
import { describeReceipt, listedReceipts, memoryReceipt } from "../src/conversation/receipts.ts";

let seq = 0;
const event = (kind: string, payload: Record<string, unknown>): CoreEvent => ({ seq: ++seq, id: `e${seq}`, at: "2026-11-28T09:00:00Z", kind, subject: null, runId: "run-1", actor: "alfred", payload });
const ABOUT = "zirma_notes/About you";

test("a fact written, asked or forgotten is a line of its own; other notes events are not", () => {
  assert.deepEqual(memoryReceipt(event("note.remembered", { page: ABOUT, entry: "h1", fact: "Flying to Osaka on Dec 3" })), { how: "noted", fact: "Flying to Osaka on Dec 3", page: ABOUT, entry: "h1" });
  assert.deepEqual(memoryReceipt(event("note.forgotten", { page: ABOUT, entry: "h2", fact: "Vegetarian" })), { how: "forgot", fact: "Vegetarian", page: ABOUT, entry: "h2" });
  assert.deepEqual(
    memoryReceipt(event("note.suggested", { page: ABOUT, kind: "remember", id: "s1", fact: "Passport expires in December", from: "From a mail: flight confirmation" })),
    { how: "asked", fact: "Passport expires in December", page: ABOUT, suggestion: "s1", from: "From a mail: flight confirmation" },
  );
  // A fact that took another's place, or would: with the one it was.
  assert.deepEqual(memoryReceipt(event("note.remembered", { page: ABOUT, entry: "h3", fact: "Lives in Beijing", was: "Lives in Shanghai" })), { how: "noted", fact: "Lives in Beijing", was: "Lives in Shanghai", page: ABOUT, entry: "h3" });
  assert.deepEqual(
    memoryReceipt(event("note.suggested", { page: ABOUT, kind: "remember", id: "s4", fact: "Weekly meeting at four", was: "Weekly meeting at three", from: "From a mail" })),
    { how: "asked", fact: "Weekly meeting at four", was: "Weekly meeting at three", page: ABOUT, suggestion: "s4", from: "From a mail" },
  );
  // A suggestion to change a page, and one recorded before the fact was part of the event, stay plain.
  assert.equal(memoryReceipt(event("note.suggested", { page: "Pour-over", kind: "edit", id: "s2" })), null);
  assert.equal(memoryReceipt(event("note.suggested", { page: ABOUT, kind: "remember", id: "s3" })), null);
  assert.equal(memoryReceipt(event("todo.added", { title: "Buy flights" })), null);
});

test("one write is one line: the page's own records of it are not listed beside the fact", () => {
  const added = event("todo.added", { title: "Book the hotel" });
  const made = event("note.created", { page: ABOUT, id: ABOUT });
  const kept = event("note.kept", { page: ABOUT, entry: "h0", created: true });
  const edited = event("note.edited", { page: ABOUT });
  const noted = event("note.remembered", { page: ABOUT, entry: "h1", fact: "Flying to Osaka on Dec 3" });
  const other = event("note.created", { page: "Travel/Osaka", id: "Travel/Osaka" });
  assert.deepEqual(listedReceipts([added, made, kept, edited, noted, other]), [added, noted, other]);
  // Without a fact, nothing is left out.
  assert.deepEqual(listedReceipts([added, edited, other]), [added, edited, other]);
});

test("where a line cannot be drawn, the receipt still reads as what happened, in the user's language", () => {
  setLocale("zh");
  assert.equal(describeReceipt(event("note.remembered", { page: ABOUT, entry: "h1", fact: "Flying to Osaka on Dec 3" })), "记下了：Flying to Osaka on Dec 3");
  assert.equal(describeReceipt(event("note.forgotten", { page: ABOUT, entry: "h2", fact: "Vegetarian" })), "忘掉了：Vegetarian");
  assert.equal(describeReceipt(event("note.remembered", { page: ABOUT, entry: "h3", fact: "Lives in Beijing", was: "Lives in Shanghai" })), "改成了：Lives in Beijing（原来：Lives in Shanghai）");
  setLocale("en");
  assert.equal(describeReceipt(event("note.remembered", { page: ABOUT, entry: "h3", fact: "Lives in Berlin", was: "Lives in Rome" })), "Changed to: Lives in Berlin (was: Lives in Rome)");
  assert.equal(describeReceipt(event("note.suggested", { page: ABOUT, kind: "remember", id: "s1", fact: "Passport expires in December", from: "from a mail" })), "Note: Passport expires in December");
});
