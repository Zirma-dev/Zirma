/** What the jots' browser tests share (notes-jots.e2e.mjs, notes-jots-today.e2e.mjs): a node on a throwaway folder with
 * days written in, and the looks at a window on it. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, throwawayWorld } from "./browser.mjs";

/** The day it is in every window here. */
const NOW = new Date(2026, 11, 30, 21, 40);
export const WORDS = {
  en: { jots: "Jots", recent: "Recent", today: "Today", write: "Write today", other: "Write another day", which: "Which day", go: "Write", hint: "Write something…", more: "More", month: ["December", "November", "December"], date: "December 30", old: "December 31, 2025", yesterday: "December 29",
    before: "Previous: December 28", none: "Each day you write is listed here", start: "Write something", on: "Keep writing" },
  zh: { jots: "小记", recent: "最近", today: "今天", write: "写今天", other: "写别的一天", which: "哪一天", go: "写这天", hint: "写点什么…", more: "更多", month: ["十二月", "十一月", "十二月"], date: "12月30日", old: "2025年12月31日", yesterday: "12月29日",
    before: "上一页：12月28日", none: "写下的每一天会列在这里", start: "写点什么", on: "接着写" },
};
export const LONG = "Finished the lighthouse book, then read the last chapter twice more. It never says why the keeper stayed, and it is the better for that. ".repeat(3).trim();
export const DAYS = {
  "2026-12-28": `${LONG}\n\nLent it to a neighbour.`,
  "2026-12-26": "# Run\n\nRan five kilometres, the knee held.",
  "2026-12-21": "Dumplings.",
  "2026-12-12": "![[bike.png]]",
  "2026-11-30": "Walked a lot this month, the soles are worn flat.",
  "2025-12-31": "Last day of the year, cleared the desk.",
};

/** A node on a folder with these days (`Jots/<date>.md`) and other files, and the way to open a window on it. */
export async function node(t, name, locale, { days = DAYS, files = {} } = {}) {
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, name);
  const root = join(dataDir, "Notes"), at = (id) => join(root, `${id}.md`);
  mkdirSync(join(root, "Jots"), { recursive: true });
  for (const [date, text] of Object.entries(days)) writeFileSync(at(`Jots/${date}`), `${text}\n`);
  for (const [id, text] of Object.entries(files)) { mkdirSync(dirname(at(id)), { recursive: true }); writeFileSync(at(id), text); }
  const notes = createNotesModule({ defaultRoot: root });
  const { home, base, op } = await serve({ modules: [notes] });
  updateSettings(home.world, { locale, firstRunAt: NOW.toISOString() });
  const read = () => notes.sync.run(home.world, {}, new AbortController().signal);
  await read();
  const open = async (item, { width = 1180, dark = false } = {}) => {
    const phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone, locale: locale === "en" ? "en-US" : "zh-CN", colorScheme: dark ? "dark" : "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(NOW);
    await page.goto(`${base}/#p=note.list${item ? `&item=${encodeURIComponent(item)}` : ""}`);
    return page;
  };
  return { root, at, op, read, open, w: WORDS[locale], text: (id) => readFileSync(at(id), "utf8").replace(/^---\n[\s\S]*?\n---\n+/, "") };
}
export const itemOf = (page) => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item"));
export const atItem = (page, item) => page.waitForFunction((want) => new URLSearchParams(location.hash.slice(1)).get("item") === want, item);
/** Every two texts drawn on the open page that lie over each other, and what is wider than it. */
export const clashes = (page) => page.locator(".nt-doc-wrap").evaluate((root) => {
  const boxes = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!node.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    // A line cut off by its box is drawn as far as the box goes.
    const clip = node.parentElement.closest(".nt-jot-words, .nt-kids, .nt-step span, .nt-today-words")?.getBoundingClientRect();
    for (const box of range.getClientRects()) {
      const bottom = clip ? Math.min(box.bottom, clip.bottom) : box.bottom, right = clip ? Math.min(box.right, clip.right) : box.right;
      const top = clip ? Math.max(box.top, clip.top) : box.top;
      if (right - box.left > 1 && bottom - top > 1) boxes.push({ text: node.data.trim().slice(0, 30), node, left: box.left, right, top, bottom });
    }
  }
  const over = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.node !== b.node && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2).map((b) => `${a.text} / ${b.text}`));
  return [...over, ...(root.scrollWidth > root.clientWidth + 1 ? [`wider than the page by ${root.scrollWidth - root.clientWidth}`] : [])];
});
export const clean = (all) => all.map((one) => one.trim());
/** Presses what `selector` finds and says, before the press is over, whether the cursor is in the words of a day that is
 * drawn, and on which of its lines. They are in it once the day has been read. The sheet has the day's first paragraph
 * before that, from the list: wait for a later one. */
export const pressed = (page, selector) => page.evaluate((what) => {
  document.querySelector(what).click();
  const doc = document.activeElement, { anchorNode } = getSelection();
  const line = doc?.classList.contains("nt-doc") ? [...doc.children].findIndex((one) => one.contains(anchorNode)) : -1;
  return { title: document.querySelector(".nt-day-title")?.firstChild.data ?? null, line, lines: doc?.children.length, empty: line >= 0 && !doc.children[line].textContent };
}, selector);
export async function until(done, ms = 6000) {
  const end = Date.now() + ms;
  while (!await done()) { assert.ok(Date.now() < end, `not in ${ms} ms: ${done}`); await new Promise((resolve) => setTimeout(resolve, 40)); }
}
