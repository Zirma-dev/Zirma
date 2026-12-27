import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "prosemirror-state";
import { readBlocks, writeBlocks } from "@zirma/module-notes/markdown";
import { afterAsked, insertAfterAsked, replaceAsked, selectedSource, translateTo } from "../src/pages/note/ask.ts";
import { blocksToDoc, docToBlocks } from "../src/pages/note/schema.ts";

const page = (markdown: string) => EditorState.create({ doc: blocksToDoc(readBlocks(markdown)) });
const markdownOf = (state: EditorState) => writeBlocks(docToBlocks(state.doc));
/** Where `words` are in the page, as an editor range. */
function find(state: EditorState, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null;
  state.doc.descendants((node, pos) => {
    if (found || !node.isText) return !found;
    const at = node.text!.indexOf(words);
    if (at !== -1) found = { from: pos + at, to: pos + at + words.length };
    return false;
  });
  assert.ok(found, `"${words}" is on the page`);
  return found;
}

test("a translation goes to the other language of the words, and to the app's for any other writing", () => {
  assert.equal(translateTo("先闷蒸 40 秒。", "zh"), "en");
  assert.equal(translateTo("先闷蒸 40 秒。", "en"), "en", "Chinese words go to English whatever the app speaks");
  assert.equal(translateTo("Swirl gently so every ground gets wet.", "zh"), "zh");
  assert.equal(translateTo("Swirl gently so every ground gets wet.", "en"), "zh");
  assert.equal(translateTo("用 V60 和 Kalita 冲", "en"), "en", "mostly Chinese, a few Latin names");
  assert.equal(translateTo("Bloom 闷蒸 with twice the water", "zh"), "zh", "mostly Latin");
  assert.equal(translateTo("ありがとう", "en"), "en", "neither: the app's language");
  assert.equal(translateTo("1:15", "zh"), "zh");
});

test("the asked words, as the file has them, can be read again after the page was edited", () => {
  const state = page("Water at **92 degrees**, bloom for 40 seconds.\n\nStir it gently.\n");
  const range = find(state, "92 degrees");
  assert.equal(selectedSource(state, { from: range.from - 9, to: range.to })?.text, "Water at **92 degrees**");
  assert.equal(selectedSource(state, { from: range.to, to: range.to }), null, "nothing in the range");
});

test("a translation takes the words' place: in a line, only those words; the rest of the page is as it was", () => {
  const state = page("Bloom for 40 seconds first, to let the gas out of the grounds.\n\nThen stir it gently.\n");
  const range = find(state, "Bloom for 40 seconds first");
  const tr = replaceAsked(state, range, "Let it sit for **40 seconds**")!;
  assert.equal(markdownOf(state.apply(tr)), "Let it sit for **40 seconds**, to let the gas out of the grounds.\n\nThen stir it gently.\n");
  assert.equal(replaceAsked(state, range, "   "), null, "nothing to put");
});

test("a translation of whole lines takes their place as lines", () => {
  const state = page("First row.\n\nSecond row.\n\nThird row.\n");
  const range = { from: find(state, "First row.").from, to: find(state, "Second row.").to };
  assert.equal(markdownOf(state.apply(replaceAsked(state, range, "Line one.\n\nLine two.")!)), "Line one.\n\nLine two.\n\nThird row.\n");
});

test("a translation can sit under the words' block, and a kept answer goes in as quote lines", () => {
  const state = page("- Grind a notch coarser.\n- Drop to 92 degrees.\n\nLastly.\n");
  const range = find(state, "a notch coarser");
  // After the list item that holds the words, before the next one.
  assert.equal(afterAsked(state.doc, range.to), find(state, "Grind a notch coarser.").to + 1);
  // Under a list item, a line is another item of the list.
  assert.equal(markdownOf(state.apply(insertAfterAsked(state, range, "Grind one step coarser.")!)), "- Grind a notch coarser.\n- Grind one step coarser.\n- Drop to 92 degrees.\n\nLastly.\n");
  const done = page("- [x] Get beans\n");
  assert.equal(markdownOf(done.apply(insertAfterAsked(done, find(done, "Get beans"), "Buy beans")!)), "- [x] Get beans\n- [ ] Buy beans\n", "a to-do's translation is not done");
  const kept = markdownOf(state.apply(insertAfterAsked(state, find(state, "Lastly"), "A coarser grind.\n\nLess bitter.", true)!));
  assert.equal(kept, "- Grind a notch coarser.\n- Drop to 92 degrees.\n\nLastly.\n\n> A coarser grind.\n\n> Less bitter.\n");
});
