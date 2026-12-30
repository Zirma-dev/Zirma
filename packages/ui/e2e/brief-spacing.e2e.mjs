/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/brief-spacing.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build). A result in sections (the morning brief), read in its card on Today:
 * how far its parts stand from each other (docs/design/style.md 7.2). A block's heading belongs to the rows under
 * it; overdue and due are two groups, further apart than their rows; in what it starts with, the way down to a row
 * belongs to the words over it; and a tag stands clear of the words beside it. Measured as seen: words by their ink,
 * tags and the ground under the lead by their edge. In Chinese and English, in a card on a wide window and on a
 * phone. No home node: the page is handed a state and what the run read. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, settled, withoutNode } from "./browser.mjs";

const TODAY = "2026-12-22";
const at = (hour, minute = 0) => new Date(2026, 11, 22, hour, minute).toISOString();
const REPLY = [
  "Start with the notice from the building: the water is off from nine tomorrow, so fill a jug tonight. (mail:v1)",
  "",
  "The afternoon is full, so the invoices are best done before lunch.",
  "",
  "## Schedule",
  "- Design review (event:e1)",
  "- Run (event:e2)",
  "- Leave by 13:30 to be on time for the review.",
  "",
  "## Todos",
  "- Pay the bills (todo:t1)",
  "- Renew the passport (todo:t2)",
  "- Sort the invoices (todo:t3)",
  "- Call the bank (todo:t4)",
  "",
  "## Mail",
  "- [Risk] The building turns the water off tomorrow from nine to noon. (mail:v1)",
  "- [Due 2026-12-24] The accountant needs last quarter's invoices. (mail:v2)",
  "- [FYI] The library's newsletter lists the holiday hours. (mail:v3)",
  "",
  "## Worth knowing",
  "- Rain from four; the run may be wet.",
  "- The train on Thursday leaves ten minutes earlier than usual.",
].join("\n");
const EVIDENCE = {
  date: TODAY, timezone: "Europe/Berlin",
  calendar: [{ id: "e1", title: "Design review", start: "14:00", end: "15:00", allDay: false, k: "blue" }, { id: "e2", title: "Run", start: "17:30", end: null, allDay: false }],
  todos: [
    { id: "t1", title: "Pay the bills", due: "2026-12-20", overdue: true }, { id: "t2", title: "Renew the passport", due: "2026-12-18", overdue: true },
    { id: "t3", title: "Sort the invoices", due: TODAY, overdue: false }, { id: "t4", title: "Call the bank", due: TODAY, overdue: false, at: "15:00" },
  ],
  mail: [{ id: "v1", subject: "Water off on Wednesday", from: "Building office <office@example.org>" }],
  cited: [{ id: "v1", subject: "Water off on Wednesday", from: "Building office", key: "me@example.com|v1" }],
};
const RUN = { id: "rb", requestId: "rb", conversationId: "c-b", goal: "Morning brief", profile: "everyday", state: "completed", createdAt: at(8), updatedAt: at(8, 5), attempt: 1, cancelRequested: false, outcome: { reply: REPLY }, context: null, automationId: "b", request: null };

function stateFor(locale) {
  const source = { account: "me@example.com", provider: "google", used: true, syncedAt: at(8), error: null, reconnect: false };
  return {
    protocol: 1, cursor: 0, receipts: {}, projects: [], proposals: [], areas: [], runs: [], conversations: [],
    notices: [{ id: "n1", eventSeq: 1, kind: "run_result", class: "tells_you", state: "pending", createdAt: at(8, 5), updatedAt: at(8, 5), claimedBy: null, claimUntil: null, expiresAt: null,
      payload: { runId: "rb", conversationId: "c-b", goal: "Morning brief", automationId: "b", status: "completed", reply: REPLY.slice(0, 200) } }],
    settings: { locale, preferredName: "Sam", model: null, thinking: null, firstRunAt: at(7) },
    views: { todo: [{ id: "list", title: "Todos" }], calendar: [{ id: "week", title: "Calendar" }], mail: [{ id: "inbox", title: "Mail" }] },
    automations: [{ id: "b", name: "Morning brief", goal: "", template: null, schedule: { at: "08:00", days: [1, 2, 3, 4, 5, 6, 7] }, enabled: true, layout: "sections", keep: "latest", notify: "always", k: "orange", conversationId: "c-b", lastSlot: null, lastRunId: "rb",
      createdAt: at(6), updatedAt: at(6), instruction: "", nextAt: null, lastRun: { id: "rb", state: "completed", at: at(8, 5), reply: REPLY } }],
    modules: {
      calendar: { today: TODAY, from: TODAY, to: TODAY, pending: [], sources: [{ ...source, canWrite: true, calendars: [{ id: "primary", name: "Me", writable: true, varied: true }] }], events: [] },
      todo: { today: TODAY, todos: [{ id: "t3", title: "Sort the invoices", done: false, createdAt: at(7), revision: "1", due: TODAY }] },
      mail: { sent: [], sources: [{ ...source, canRead: true, canSend: false }], messages: [] },
    },
  };
}

/** The distances a reader sees in the brief. Words by their ink (.25em to .95em of the line box), a tag and the
 * ground under the lead by their edge. */
function room() {
  const brief = document.querySelector(".morning-brief");
  const TAG = ".brief-tag";
  // What is seen in these elements: each piece of ink and each tag, as { top, bottom, left, right }.
  const seen = (...elements) => {
    const found = [];
    for (const element of elements) {
      for (const tag of element.matches(TAG) ? [element] : element.querySelectorAll(TAG)) { const box = tag.getBoundingClientRect(); if (box.width) found.push(box); }
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || node.parentElement.closest(TAG)) continue;
        const size = parseFloat(getComputedStyle(node.parentElement).fontSize), range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.width > 0) { const start = rect.top + (rect.height - size * 1.2) / 2; found.push({ top: start + size * 0.25, bottom: start + size * 0.95, left: rect.left, right: rect.right }); }
      }
    }
    return found;
  };
  const top = (...elements) => Math.min(...seen(...elements).map((one) => one.top));
  const bottom = (...elements) => Math.max(...seen(...elements).map((one) => one.bottom));
  // Each block's heading: the room over it (from the block before; for the first, from the ground under the lead)
  // and the room under it (to the first thing in its block).
  const blocks = [...brief.querySelectorAll(".brief-section")];
  const heads = blocks.map((block, index) => {
    const title = block.querySelector(".brief-section-head h3"), rest = [...block.children].filter((child) => !child.matches(".brief-section-head"));
    const before = index ? bottom(blocks[index - 1]) : brief.querySelector(".brief-advice").getBoundingClientRect().bottom;
    return [top(title) - before, top(...rest) - bottom(title)];
  });
  // Todos: row to row inside a group, and the last row of a group to the next group's label.
  const groups = [...brief.querySelectorAll(".brief-task-group")], rows = [], apart = [];
  groups.forEach((group, index) => {
    const titles = [...group.querySelectorAll(".brief-task-title")];
    titles.slice(1).forEach((title, n) => rows.push(top(title) - bottom(titles[n])));
    if (index) apart.push(top(group.querySelector("h4")) - bottom(groups[index - 1]));
  });
  // The lead: its first row's words to that row's way down, and the way down to the next row.
  const [first, second] = brief.querySelectorAll(".brief-advice-row");
  const lead = { link: top(first.querySelector("button")) - bottom(first.querySelector(".md")), next: top(second) - bottom(first) };
  // Mail: how clear each tag stands of its row's words (beside them on a wide card, over them on a narrow one),
  // and a row's words to the next row's tag.
  const mail = [...brief.querySelectorAll(".brief-mail-rows > li")], beside = [], over = [], next = [];
  mail.forEach((row, index) => {
    const tag = row.querySelector(TAG).getBoundingClientRect(), words = seen(row.querySelector(".md"));
    if (words[0].top < tag.bottom) beside.push(Math.min(...words.map((one) => one.left)) - tag.right); else over.push(words[0].top - tag.bottom);
    if (index) next.push(row.querySelector(TAG).getBoundingClientRect().top - bottom(mail[index - 1]));
  });
  return { heads, rows, apart, lead, beside, over, next, sideways: document.documentElement.scrollWidth > innerWidth };
}

for (const locale of ["zh", "en"]) {
  test(`The brief in its card (${locale}): a heading stands by its rows, groups stand apart, a tag stands clear of its words`, async (t) => {
    const browser = await chrome(t);
    for (const [width, height] of [[1280, 900], [375, 780]]) {
      const phone = width < 600;
      const page = await browser.newPage({ viewport: { width, height }, locale: locale === "zh" ? "zh-CN" : "en-US", serviceWorkers: "block", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(new Date(2026, 11, 22, 11, 17));
      await withoutNode(page, stateFor(locale));
      await page.route("**/api/models", (route) => route.fulfill({ json: { models: [{ id: "m", provider: "p", name: "M" }], providers: [] } }));
      await page.route("**/api/runs/rb", (route) => route.fulfill({ json: { run: RUN, events: [] } }));
      await page.route("**/api/runs/rb/sources", (route) => route.fulfill({ json: { evidence: EVIDENCE } }));
      await page.goto("https://zirma.test/#p=core.today");
      await page.locator(".today-group[data-g=advice]").waitFor();
      await page.waitForTimeout(400);
      await page.keyboard.press("Escape");
      await page.locator(".welcome").waitFor({ state: "detached" });
      await page.locator(".today-group[data-g=advice] .today-row").first().click();
      await page.locator(".today-pop .morning-brief[data-source-state=recorded]").waitFor();
      await settled(page);

      const seen = await page.evaluate(room), said = `${width}px: ${JSON.stringify(seen)}`;
      assert.equal(seen.sideways, false, `the page does not scroll sideways: ${said}`);
      assert.equal(seen.heads.length, 4, said);
      // The first heading is under the lead's ground: it is no nearer that than its own rows. The others have 1.5
      // times the room over them that they have under them.
      assert.ok(seen.heads[0][0] >= seen.heads[0][1], `the first heading is nearer its rows than the lead over it: ${said}`);
      assert.ok(seen.heads.slice(1).every(([over, under]) => over >= 1.5 * under), `a heading has 1.5 times the room over it that it has under it: ${said}`);
      // Overdue and due (within a pixel: ink is reckoned from the font's size).
      assert.ok(seen.rows.length === 2 && seen.apart.length === 1 && seen.apart[0] >= 1.5 * Math.max(...seen.rows) - 1, `overdue and due stand 1.5 times further apart than their rows: ${said}`);
      assert.ok(seen.lead.next >= 1.5 * seen.lead.link, `in the lead, the next row stands 1.5 times further off than a row's own way down: ${said}`);
      if (phone) assert.ok(seen.over.length === 3 && seen.next.every((gap) => gap >= 1.5 * Math.max(...seen.over)), `on a phone a tag is over its words, nearer them than the row before: ${said}`);
      else assert.ok(seen.beside.length === 3 && Math.min(...seen.beside) >= 8, `the widest tag stands clear of the words beside it: ${said}`);
      await page.close();
    }
  });
}
