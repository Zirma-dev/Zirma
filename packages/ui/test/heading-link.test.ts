/** A link to a part of a page goes by its heading (`[[#heading]]`, `[[page#heading]]`, notes-agent.md §3.8): the heading is
 * found by its words, case and spaces aside, and nothing else counts as one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readBlocks } from "@zirma/module-notes/markdown";
import { headingBlock } from "../src/pages/note/suggest.ts";
import { blocksToDoc } from "../src/pages/note/schema.ts";

test("a heading is found by its words; a line with the same words is not a heading", () => {
  const doc = blocksToDoc(readBlocks("Combiner merges locally first.\n\n## Map stage\n\nRead in.\n\n### Combiner\n\nOptional.\n"));
  const at = headingBlock(doc, "combiner");
  assert.notEqual(at, -1);
  assert.equal(doc.nodeAt(at)?.type.name, "heading");
  assert.equal(doc.nodeAt(at)?.textContent, "Combiner");
  assert.equal(doc.nodeAt(headingBlock(doc, "  Map   stage "))?.textContent, "Map stage");
  assert.equal(headingBlock(doc, "Reduce"), -1);
  assert.equal(headingBlock(doc, ""), -1);
});
