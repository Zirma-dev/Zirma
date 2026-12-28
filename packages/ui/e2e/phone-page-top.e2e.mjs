/** The top of every page on a phone: its name stands 16 under the status bar (at 4 it was up against the clock), its
 * icon and the page's own first words start on one edge, 16 in, and nothing is said twice: with nothing in the
 * calendar or no mailbox connected only the page's first line says so, and Settings has its name alone. The back arrow
 * is there only with a page to go back to, and the name does not move for it, unless the line beside it no longer fits
 * there. In Chinese and English at 320 and 402 px; no words overlap. The status bar is Chrome's safe-area emulation. No
 * home node: the page is handed a state.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build; SHOTS=<folder> keeps screenshots. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chrome, withoutNode } from "./browser.mjs";

const BAR = 62, EDGE = 16;
const TODAY = "2026-12-22";
const at = (hour) => new Date(2026, 11, 22, hour).toISOString();
const account = "sam@example.com";

/** Zirma's own calendar, with nothing in it: always there, also with no account connected. */
const OWN = { account: "zirma", provider: "zirma", used: false, name: "Zirma", syncedAt: null, error: null, reconnect: false, canWrite: true, calendars: [{ id: "zirma", name: "Zirma", k: "blue", writable: true, varied: true }] };

const stateFor = (locale, connected) => {
  const sources = connected ? [{ account, name: "gmail", syncedAt: at(8), error: null, reconnect: false, canRead: true, canSend: true, canModify: true }] : [];
  const talk = (id, title) => ({ id, title, createdAt: at(7), updatedAt: at(8), archivedAt: null, model: null, thinking: null, busy: 0, attention: 0, lastGoal: null, projectId: null, mode: null, base: null, unreadReplyId: null });
  return {
    protocol: 1, cursor: 0, areas: [], receipts: {}, projects: [], proposals: [], automations: [], runs: [], notices: [],
    conversations: [talk("c1", "Three broadband plans")], settings: { locale, firstRunAt: at(7), pages: { order: [] }, mailboxes: { names: {}, defaultFrom: null } },
    views: { calendar: [{ id: "week", title: "Calendar" }], todo: [{ id: "list", title: "Todos" }], mail: [{ id: "inbox", title: "Mail" }] },
    modules: {
      calendar: { today: TODAY, from: "2026-12-01", to: "2027-01-31", events: [], pending: [], sources: [...sources.map((one) => ({ ...one, provider: "google", used: true, canWrite: true, calendars: [{ id: "primary", name: "Sam", k: "blue", writable: true, varied: true }] })), OWN] },
      todo: { today: TODAY, todos: [{ id: "t1", title: "Sort the invoices", done: false, createdAt: at(7), revision: "1", due: TODAY }] },
      mail: { sources, sent: [], defaultFrom: connected ? account : null, messages: connected ? [{ id: "m1", account, threadId: "m1", from: "Ana", fromEmail: "ana@example.com", subject: "Lunch next week?", snippet: "", receivedAt: at(9), unread: true, important: false, starred: false, inInbox: true, category: "primary", link: "https://mail.example.com/" }] : [] },
    },
  };
};

/** What of each page stands on its left edge, and whether something is said beside its name. */
const PAGES = [
  { key: "calendar.week", first: ".cal-period", beside: true },
  { key: "calendar.week", off: true, first: ".cal-note", beside: false },
  { key: "todo.list", first: ".todo-views, .todo-day-head h3, .todo-byday .check", beside: true },
  { key: "mail.inbox", first: ".mail-phone-row, .mail-dot", beside: true },
  { key: "mail.inbox", off: true, first: ".source-bar", beside: false },
  { key: "core.automations", first: ".au-list .st-node > svg", beside: true },
  { key: "core.chat", first: ".ch-list .st-node > svg, .ch-list .st-label", beside: false },
  { key: "core.settings", first: ".set-tab:first-child svg, .set-group-head h3", beside: false },
];

/** How many of the words and buttons at the top lie over one another, and whether anything runs off the screen. */
const laid = (page) => page.evaluate(() => {
  const boxes = [...document.querySelectorAll(".page-head h1, .page-sub, .page-head > button, .source-bar > *, .cal-note > *, .set-tab, .todo-bar > *")]
    .map((one) => one.getBoundingClientRect()).filter((box) => box.width && box.height);
  let over = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) over++;
  }
  return { over, wide: document.documentElement.scrollWidth > innerWidth };
});

for (const locale of ["zh", "en"]) for (const width of [320, 402]) {
  test(`The top of a phone's pages (${locale}, ${width}px): under the status bar, on one edge, nothing said twice`, async (t) => {
    const browser = await chrome(t);
    await Promise.all(PAGES.map(async ({ key, off, first, beside }) => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale, reducedMotion: "reduce" });
      const name = `${key}${off ? " (not connected)" : ""}`;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: BAR, bottom: 34 } });
      await page.clock.setFixedTime(new Date(2026, 11, 22, 11));
      await withoutNode(page, stateFor(locale, !off));
      await page.goto(`https://zirma.test/#p=${key}`);
      await page.locator(first).first().waitFor();

      const row = await page.locator(".page-head").evaluate((head) => {
        const box = (one) => one.getBoundingClientRect(), icon = head.querySelector("h1 svg");
        return { heading: box(head.querySelector(".page-heading")).top,
          lines: Math.min(...[...icon.children].map((one) => box(one).left)), said: head.querySelector(".page-sub")?.textContent ?? "" };
      });
      assert.ok(row.heading >= BAR + 16, `${name}: 16 under the status bar (${row.heading})`);
      assert.ok(Math.abs(row.lines - EDGE) <= 4, `${name}: the icon on the edge (${row.lines})`);
      assert.equal(!!row.said, beside, `${name}: beside its name “${row.said}”`);

      // A label's or a heading's own padding is inside its box: its words are what is measured.
      const starts = await page.locator(first).evaluateAll((all) => all.map((one) => {
        const range = document.createRange();
        range.selectNodeContents(one);
        const inner = range.getBoundingClientRect(), box = one.getBoundingClientRect();
        return [one.className.baseVal ?? one.className, one instanceof SVGElement || !inner.width ? box.left : Math.min(inner.left, box.left + parseFloat(getComputedStyle(one).paddingLeft))];
      }));
      for (const [what, left] of starts) assert.ok(Math.abs(left - EDGE) <= 3, `${name}: ${what || "its first words"} on the edge (${left})`);

      assert.deepEqual(await laid(page), { over: 0, wide: false }, `${name}: nothing overlaps or runs off the screen`);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `phone-page-top-${key}${off ? "-off" : ""}-${locale}-${width}.png`) });
      await page.close();
    }));
  });

  test(`A phone's back arrow (${locale}, ${width}px): only with a page to go back to, and the name stays where it is`, async (t) => {
    const browser = await chrome(t);
    const open = async (key) => {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale, reducedMotion: "reduce" });
      await page.clock.setFixedTime(new Date(2026, 11, 22, 11));
      await withoutNode(page, stateFor(locale, true));
      await page.goto(`https://zirma.test/#p=${key}`);
      await shown(page, key);
      return page;
    };
    const shown = (page, key) => page.locator(`.page[data-page="${key}"] .page-head h1`).waitFor();
    const head = (page) => page.locator(".page-head").evaluate((one) => {
      const name = one.querySelector("h1").getBoundingClientRect(), line = one.querySelector(".page-sub")?.getBoundingClientRect();
      return { height: one.offsetHeight, name: name.top, under: !!line && line.top >= name.bottom };
    });
    const visit = [...new Set(PAGES.map((one) => one.key))];

    // Each page opened first, with nothing to go back to.
    const alone = Object.fromEntries(await Promise.all(visit.map(async (key) => {
      const page = await open(key);
      assert.equal(await page.locator(".page-head > button").count(), 0, `${key}: no arrow on the first page`);
      const at = await head(page);
      await page.close();
      return [key, at];
    })));

    // The same pages one after another, and back through them.
    const page = await open(visit[0]);
    const arrow = page.locator(".page-head > button");
    for (const key of visit.slice(1)) {
      await page.evaluate((to) => { location.hash = `p=${to}`; }, key);
      await shown(page, key);
      assert.equal(await arrow.count(), 1, `${key}: back, and nothing for forward`);
      const box = await arrow.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44 && box.x + box.width <= width, `${key}: a thumb's size, on the screen (${JSON.stringify(box)})`);
      // The arrow can leave the line beside the name no room there; under the name, it takes the name up a little.
      const at = await head(page);
      if (at.under === alone[key].under) assert.deepEqual(at, alone[key], `${key}: the name where it is without the arrow`);
      else assert.ok(at.under && width === 320, `${key}: only on the narrowest phone does the line go under the name`);
      assert.deepEqual(await laid(page), { over: 0, wide: false }, `${key}: nothing overlaps or runs off the screen`);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `phone-back-${key}-${locale}-${width}.png`) });
    }
    for (const key of visit.slice(0, -1).reverse()) { await arrow.tap(); await shown(page, key); }
    assert.equal(await arrow.count(), 0, "back on the first page, with nothing before it");
  });
}
