/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/result-reading-spacing.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build). A plain result (an automation's report, not in sections), read in its
 * card on Today: how far its parts stand from each other (docs/design/style.md 7.2). The room between its blocks is
 * one of the steps; a heading belongs to what is under it and starts a part, so it stands further from the words
 * over it than two paragraphs stand from each other; a list holds together. Measured as seen: words by their ink.
 * In Chinese and English, in a card on a wide window and on a phone. No home node: the page is handed a state. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, settled, withoutNode } from "./browser.mjs";

const TODAY = "2026-12-22";
const at = (hour, minute = 0) => new Date(2026, 11, 22, hour, minute).toISOString();
const REPLY = [
  "The week went mostly as planned. Two things slipped, and one of them needs a decision before Friday, because the cheaper price ends with the month.",
  "",
  "Everything else can wait until after the holidays.",
  "",
  "# What happened",
  "",
  "The invoices of last quarter are sorted by month and sent to the accountant.",
  "",
  "The passport form is filled in but not sent.",
  "",
  "## Done",
  "",
  "- Paid the bills",
  "- Sorted the invoices of last quarter by month and sent them to the accountant with a short note about the two that are missing",
  "- Called the bank",
  "",
  "After that the list is empty.",
  "",
  "**Decision:** renew the lease for one year or two.",
  "",
  "- The dentist moved to the third floor.",
  "",
  "- The train on Thursday leaves ten minutes earlier than usual.",
  "",
  "That is all for this week.",
].join("\n");
const RUN = { id: "rb", requestId: "rb", conversationId: "c-b", goal: "Weekly review", profile: "everyday", state: "completed", createdAt: at(8), updatedAt: at(8, 5), attempt: 1, cancelRequested: false, outcome: { reply: REPLY }, context: null, automationId: "b", request: null };

const stateFor = (locale) => ({
  protocol: 1, cursor: 0, receipts: {}, projects: [], proposals: [], areas: [], runs: [], conversations: [],
  notices: [{ id: "n1", eventSeq: 1, kind: "run_result", class: "tells_you", state: "pending", createdAt: at(8, 5), updatedAt: at(8, 5), claimedBy: null, claimUntil: null, expiresAt: null,
    payload: { runId: "rb", conversationId: "c-b", goal: "Weekly review", automationId: "b", status: "completed", reply: REPLY.slice(0, 200) } }],
  settings: { locale, preferredName: "Sam", model: null, thinking: null, firstRunAt: at(7) },
  views: { todo: [{ id: "list", title: "Todos" }], calendar: [{ id: "week", title: "Calendar" }], mail: [{ id: "inbox", title: "Mail" }] },
  automations: [{ id: "b", name: "Weekly review", goal: "", template: null, schedule: { at: "08:00", days: [1, 2, 3, 4, 5, 6, 7] }, enabled: true, keep: "latest", notify: "always", k: "orange", conversationId: "c-b", lastSlot: null, lastRunId: "rb",
    createdAt: at(6), updatedAt: at(6), instruction: "", nextAt: null, lastRun: { id: "rb", state: "completed", at: at(8, 5), reply: REPLY } }],
  modules: {
    calendar: { today: TODAY, from: TODAY, to: TODAY, pending: [], sources: [], events: [] },
    todo: { today: TODAY, todos: [] },
    mail: { sent: [], sources: [], messages: [] },
  },
});

/** The distances a reader sees between the result's blocks. Words by their ink (.25em to .95em of the line box). */
function room() {
  const md = document.querySelector(".today-pop .inbox-result-reading > .md");
  // The lines of words in an element, from the top down, as { top, bottom }.
  const lines = (element) => {
    const found = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const size = parseFloat(getComputedStyle(node.parentElement).fontSize), range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 0) { const start = rect.top + (rect.height - size * 1.2) / 2; found.push({ top: start + size * 0.25, bottom: start + size * 0.95 }); }
    }
    return found.sort((a, b) => a.top - b.top);
  };
  const top = (element) => lines(element)[0].top, bottom = (element) => lines(element).at(-1).bottom;
  const blocks = [...md.children];
  const kind = (element) => element.matches(".md-h") ? "heading" : element.matches("ul, ol") ? "list" : "words";
  // What stands between two blocks next to each other: the declared room, and the room as seen.
  const steps = blocks.slice(1).map((block) => parseFloat(getComputedStyle(block).marginTop));
  const between = (first, second) => blocks.slice(1).flatMap((block, index) => kind(blocks[index]) === first && kind(block) === second ? [top(block) - bottom(blocks[index])] : []);
  // The items of each list: item to item, and line to line inside an item that takes more than one line.
  const items = [], inItem = [];
  for (const list of blocks.filter((block) => kind(block) === "list")) {
    const all = [...list.children];
    all.slice(1).forEach((item, index) => items.push(top(item) - bottom(all[index])));
    for (const item of all) { const own = lines(item); own.slice(1).forEach((line, index) => { if (line.top - own[index].top > 4) inItem.push(line.top - own[index].bottom); }); }
  }
  return {
    steps, gaps: blocks.filter((block) => kind(block) === "list").map((list) => parseFloat(getComputedStyle(list).rowGap)),
    words: between("words", "words"), overHeading: [...between("words", "heading"), ...between("list", "heading")], underHeading: [...between("heading", "words"), ...between("heading", "list")],
    afterList: between("list", "words"), items, inItem, sideways: document.documentElement.scrollWidth > innerWidth,
  };
}

const SCALE = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64];

for (const locale of ["zh", "en"]) {
  test(`A plain result in its card (${locale}): its blocks stand a step apart, a heading starts a part, a list holds together`, async (t) => {
    const browser = await chrome(t);
    for (const [width, height] of [[1280, 900], [375, 780]]) {
      const phone = width < 600;
      const page = await browser.newPage({ viewport: { width, height }, locale: locale === "zh" ? "zh-CN" : "en-US", serviceWorkers: "block", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(new Date(2026, 11, 22, 11, 17));
      await withoutNode(page, stateFor(locale));
      await page.route("**/api/models", (route) => route.fulfill({ json: { models: [{ id: "m", provider: "p", name: "M" }], providers: [] } }));
      await page.route("**/api/runs/rb", (route) => route.fulfill({ json: { run: RUN, events: [] } }));
      await page.goto("https://zirma.test/#p=core.today");
      await page.locator(".today-group .today-row").first().waitFor();
      await page.waitForTimeout(400);
      await page.keyboard.press("Escape");
      await page.locator(".welcome").waitFor({ state: "detached" });
      await page.locator(".today-group .today-row").first().click();
      await page.locator(".today-pop .inbox-result-reading > .md").waitFor();
      await settled(page);

      const seen = await page.evaluate(room);
      const where = `${locale}, ${width} wide: ${JSON.stringify(seen)}`;
      assert.equal(seen.sideways, false, `the page does not scroll sideways (${where})`);
      for (const step of [...seen.steps, ...seen.gaps]) assert.ok(SCALE.includes(step), `the room between two blocks or two items is a step of the scale, not ${step} (${where})`);
      assert.ok(seen.words.length >= 2 && seen.overHeading.length === 3 && seen.underHeading.length === 3 && seen.items.length === 3 && seen.inItem.length >= 1, `every kind of distance is on the page (${where})`);
      const paragraphs = Math.max(...seen.words);
      // A heading belongs to what is under it, and what it starts stands apart from the words before it.
      for (const [index, over] of seen.overHeading.entries()) {
        assert.ok(over >= 1.5 * seen.underHeading[index], `a heading has at least 1.5 times the room over it that it has under it (${where})`);
        assert.ok(over >= 1.3 * paragraphs, `a heading stands further from the words over it than two paragraphs stand from each other (${where})`);
      }
      assert.ok(Math.max(...seen.underHeading) < Math.min(...seen.words), `a heading is nearer to its own words than two paragraphs are to each other (${where})`);
      // A list: its lines, then its items, then the words after it, each further apart than the one before.
      const tight = seen.items[0];
      assert.ok(tight > Math.max(...seen.inItem) + 2, `an item stands further from the next than its own lines do (${where})`);
      assert.ok(Math.min(...seen.afterList) >= 1.4 * tight - 0.5, `the words after a list stand further from it than its items stand from each other (${where})`);
      assert.ok(seen.items[2] > tight, `items written with blank lines between them stand further apart (${where})`);
      await page.close();
    }
  });
}
