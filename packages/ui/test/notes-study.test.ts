/** Lines that came from a file (docs/design/notes-study.md 3.2), as the editor tells them apart: a line whose last
 * link is to a page of a PDF or text file came from it; every other line is the user's. Plain rules, no editor. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readBlocks } from "@zirma/module-notes/markdown";
import { blocksToDoc } from "../src/pages/note/schema.ts";
import { byLecture, countLines, countText, disagrees, fileTarget, fromFile, guessTitle, lectureNumber, matchPage } from "../src/pages/note/study.ts";

const PAGE = [
  "![[Lecture 20 slides.pdf]]",
  "",
  "## Margin",
  "",
  "- find a line that splits the two classes, as far from both as can be",
  "- the hyperplane is w·x + b = 0 [[Attachments/Lecture 20 slides.pdf#page=3|p.3]]",
  "- margin = 2/||w||  ??why this one",
  "  - on the support vectors |w·x+b| = 1 [[Attachments/Lecture 20 slides.pdf#page=5|p.5]]",
  "- a larger γ in the RBF kernel is smoother",
  "  - 对不上：the slides say a larger γ bends the boundary more [[Attachments/Lecture 20 slides.pdf#page=25|p.25]]",
  "- a line from the handout [[handout.txt]]",
  "- see [[Lecture 8]]",
  "",
].join("\n");

test("a link to a page of a file is read as the file and the page; a link to a page of the notes is not one", () => {
  assert.deepEqual(fileTarget("Attachments/Lecture 20 slides.pdf#page=12"), { name: "Attachments/Lecture 20 slides.pdf", page: 12 });
  assert.deepEqual(fileTarget("handout.txt"), { name: "handout.txt", page: null });
  assert.equal(fileTarget("Lecture 8"), null);
  assert.equal(fileTarget("picture.png"), null);
});

test("which lines came from a file, which says the file disagrees, and how many are the user's", () => {
  const doc = blocksToDoc(readBlocks(PAGE));
  const lines: Array<[string, boolean, boolean]> = [];
  doc.forEach((block) => { if (block.textContent.trim()) lines.push([block.textContent.slice(0, 8), fromFile(block), disagrees(block)]); });
  assert.deepEqual(lines.map(([, from]) => from), [false, false, true, false, true, false, true, true, false]);
  assert.deepEqual(lines.filter(([, , warn]) => warn).length, 1);
  assert.deepEqual(countLines(doc), { mine: 4, from: 4 }, "the heading is neither");
  // The page's Markdown, counted before it is open (the bar over it): the same answer.
  assert.deepEqual(countText(PAGE), { mine: 4, from: 4 });
  assert.deepEqual(countText("- one line of mine\n"), { mine: 1, from: 0 });
  assert.deepEqual(countText("- point [[a.pdf#page=2|p.2]]\n\n> [!explain] Explained\n> Like a room of people.\n> A second sentence.\n\n- mine\n"), { mine: 1, from: 1 }, "the explained block is Zirma's");
});

test("a name's number is its first number, for order and matching; a new page is named after its file", () => {
  const names = ["第01讲 绪论.pdf", "L02-linear-algebra-recap.pdf", "lecture04_logistic.pdf", "Chapter 5.pdf", "06 Decision trees.pdf", "Midterm review.pptx", "Attention Is All You Need.pdf"];
  assert.deepEqual(names.map(lectureNumber), [1, 2, 4, 5, 6, null, null]);
  assert.equal(guessTitle("第01讲 绪论.pdf"), "第01讲 绪论");
  assert.equal(guessTitle("L02-linear-algebra-recap.pdf"), "L02 linear algebra recap");
  assert.equal(guessTitle("lecture04_logistic.pdf"), "lecture04 logistic");
  assert.equal(guessTitle("Attention Is All You Need.pdf"), "Attention Is All You Need");
  assert.deepEqual(fileTarget("grades.csv#row=42"), { name: "grades.csv", page: null, row: 42 });
});

test("a file is matched to the one page with its lecture's number, and files are put in lecture order", () => {
  const pages = [{ id: "ML/Lecture 3 Linear regression", title: "Lecture 3 Linear regression" }, { id: "ML/Lecture 8 Regularisation", title: "Lecture 8 Regularisation" }, { id: "ML/Final", title: "Final" }];
  assert.equal(matchPage("L03-linear-regression.pdf", pages), "ML/Lecture 3 Linear regression");
  assert.equal(matchPage("第4讲.pdf", pages), null);
  assert.equal(matchPage("notes.pdf", pages), null);
  assert.deepEqual(byLecture([{ name: "第10讲.pdf" }, { name: "Midterm review.pptx" }, { name: "L02.pdf" }, { name: "第1讲.pdf" }]).map((one) => one.name), ["第1讲.pdf", "L02.pdf", "第10讲.pdf", "Midterm review.pptx"]);
});
