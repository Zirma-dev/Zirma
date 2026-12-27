import assert from "node:assert/strict";
import { test } from "node:test";
import { DOMParser as LinkeDOMParser } from "linkedom";
import { looksLikeMarkdown, markedLines, pastedHTML, pastedMarkdown, textSlice, wordsSlice } from "../src/pages/note/schema.ts";

// The paste helpers parse HTML with the browser's DOMParser; linkedom stands in for it here. A browser puts a bare
// fragment in a whole document by itself; linkedom needs to be given one.
class DOMParser {
  parseFromString(html: string, type: "text/html") {
    return new LinkeDOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, type);
  }
}
(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

/** The items a pasted HTML becomes: kind, depth, done, words. */
const items = (html: string) => {
  const doc = new DOMParser().parseFromString(pastedHTML(html), "text/html");
  return [...doc.querySelectorAll("[data-nt-item]")].map((one) => {
    const el = one as unknown as { dataset: Record<string, string>; textContent: string };
    return [el.dataset.ntItem, Number(el.dataset.depth), el.dataset.checked ?? "", el.textContent.replace(/\s+/g, " ").trim()];
  });
};

test("plain text: other apps' bullets and boxes are read as Markdown's lists", () => {
  assert.equal(pastedMarkdown("• first\n• second\n\t◦ child"), "- first\n- second\n\t- child");
  assert.equal(pastedMarkdown("☐ shop\n☑ wash\n✅ file"), "- [ ] shop\n- [x] wash\n- [x] file");
  assert.equal(pastedMarkdown("[ ] shop\n[x] wash"), "- [ ] shop\n- [x] wash");
  assert.equal(pastedMarkdown("•nospace"), "- nospace");
  for (const text of ["• a", "☐ a", "[x] a", "  ◦ a"]) assert.ok(looksLikeMarkdown(text), text);
  assert.ok(!looksLikeMarkdown("a plain line of words\nand another"));
});

test("plain text: a line right after a list item is a line of its own, an indented one stays in the item", () => {
  assert.equal(pastedMarkdown("Title\n- a\nplain line"), "Title\n- a\n\nplain line");
  assert.equal(pastedMarkdown("- a\n  more of a\n- b"), "- a\n  more of a\n- b");
  assert.equal(pastedMarkdown("- a\n\nplain line"), "- a\n\nplain line");
});

test("plain text: code is left as it is", () => {
  assert.equal(pastedMarkdown("```\n• a\n- b\nc\n```"), "```\n• a\n- b\nc\n```");
});

test("plain text: Markdown is read as Markdown, or, when only the words are wanted, kept as written", () => {
  const blocks = (slice: ReturnType<typeof wordsSlice>) => slice.content.content.map((node) => [node.type.name, node.textContent]);
  const text = "# Title\r\n\r\n- **item**\nplain line";
  assert.deepEqual(blocks(textSlice(text)).slice(0, 2), [["heading", "Title"], ["item", "item"]]);
  assert.deepEqual(blocks(wordsSlice(text)), [["paragraph", "# Title"], ["paragraph", "- **item**"], ["paragraph", "plain line"]]);
  assert.deepEqual(blocks(textSlice("one line\nand another")), blocks(wordsSlice("one line\nand another")));
  assert.deepEqual(blocks(wordsSlice("\n")), [["paragraph", ""]]);
});

test("HTML: to-dos from a checkbox, aria-checked, or a checklist class", () => {
  assert.deepEqual(items('<ul><li><input type="checkbox" checked>done</li><li><input type="checkbox">open</li></ul>'),
    [["task", 0, "true", "done"], ["task", 0, "false", "open"]]);
  assert.deepEqual(items('<ul><li role="checkbox" aria-checked="true"><p>a</p></li><li role="checkbox" aria-checked="false"><p>b</p></li></ul>'),
    [["task", 0, "true", "a"], ["task", 0, "false", "b"]]);
  assert.deepEqual(items('<ul class="to-do-list"><li><div class="checkbox checkbox-on"></div><span>a</span></li><li><div class="checkbox checkbox-off"></div><span>b</span></li></ul>'),
    [["task", 0, "true", "a"], ["task", 0, "false", "b"]]);
  assert.deepEqual(items('<ul class="checklist"><li class="checked">a</li><li>b</li></ul>'),
    [["task", 0, "true", "a"], ["task", 0, "false", "b"]]);
});

test("HTML: a list item whose words begin with a box is a to-do; plain lists stay lists", () => {
  assert.deepEqual(items("<ul><li>☐ a</li><li>[x] b</li></ul>"), [["task", 0, "false", "a"], ["task", 0, "true", "b"]]);
  assert.deepEqual(items("<ol><li>a<ul><li>b</li></ul></li></ol>"), [["ordered", 0, "", "a"], ["bullet", 1, "", "b"]]);
});

test("HTML: paragraphs written as list items become items", () => {
  assert.deepEqual(items("<p>• a</p><p>☑ b</p><p>plain</p>"), [["bullet", 0, "", "a"], ["task", 0, "true", "b"]]);
  const word = `<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span>one</p>
    <p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>o<span>&nbsp;</span></span>two</p>
    <p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span>three</p>`;
  assert.deepEqual(items(word), [["bullet", 0, "", "one"], ["bullet", 1, "", "two"], ["ordered", 0, "", "three"]]);
  // The editor's own items, copied from another page, are left as they are.
  assert.equal(markedLines('<div data-nt-item="task" data-checked="true"><div class="nt-item-text">• x</div></div>'),
    '<div data-nt-item="task" data-checked="true"><div class="nt-item-text">• x</div></div>');
});
