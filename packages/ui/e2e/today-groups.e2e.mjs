/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/today-groups.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Today in groups
 * (docs/design/today-and-inbox.md 3.1d): on a wide page what waits on the user stands beside the day, so the day does
 * not move down when something comes in; a narrow page and a phone read the same groups in one column, what waits
 * first; overdue todos are rows under the todos, the latest gone by first, the rest counted. In Chinese and English;
 * no words overlap or leave the page. And what waits and is on the page is not also said over it
 * (status-and-speech.md §8): Zirma's card stays away while the thing is in view, a new one is lit where it lands, and
 * on a page that does not list it the card still says it once. Spacing (docs/design/style.md §7.2), words to words: a
 * group's name has at least 1.5 times the room over it that it has under it, and on a wide page a group stands at least
 * 1.5 times further from the next than its rows stand from each other; the card that opens over the page has its
 * heading on its close button's line. A real home node on a throwaway world. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { openProposal, updateSettings } from "@zirma/core";
import { todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const WORDS = {
  zh: { loose: "订周末的火车票", long: "把上个季度所有的发票按月份整理好发给会计", late: ["给房东转房租", "续护照", "交报销", "还图书馆的书"], ago: ["2 天前", "12 天前", "99+ 天前"], more: "还有 1 条逾期", waiting: "等你", todos: "待办" },
  en: { loose: "Book the weekend train", long: "Sort every invoice of last quarter by month and send them to the accountant", late: ["Pay the rent", "Renew passport", "File expenses", "Return the library books"], ago: ["2d ago", "12d ago", "99d+"], more: "1 more overdue", waiting: "Waiting", todos: "Todos" },
};
const day = (n) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA");

/** Words that run into other words, are cut short, or lie outside the page. */
const untidy = (page) => page.evaluate(() => {
  const edge = document.querySelector(".today").getBoundingClientRect();
  const boxes = [...document.querySelectorAll(".today-when, .today-text, .today-go, .today-name > span, .today-name small, .today-fold, .today-count, .today-brief span, .today-hi, .today-next, .today-btn")]
    .filter((el) => el.getClientRects().length && el.textContent.trim()).map((el) => ({ el, r: el.getBoundingClientRect() }));
  const bad = [];
  for (const { el, r } of boxes) if (r.left < edge.left - 0.5 || r.right > edge.right + 0.5) bad.push(`outside the page: ${el.textContent.slice(0, 20)}`);
  for (const { el } of boxes) if (el.matches(".today-when, .today-name small") && el.scrollWidth > el.clientWidth + 1) bad.push(`cut short: ${el.textContent}`);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) bad.push(`${a.el.textContent.slice(0, 16)} × ${b.el.textContent.slice(0, 16)}`);
  }
  return bad;
});

/** The room around each group's name after the first, and between rows, from words to words: a line of words is taken
 * as its ink, from a quarter to 0.95 of its size down its box. */
function spacing() {
  const ink = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), tops = [], bottoms = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const size = parseFloat(getComputedStyle(node.parentElement).fontSize), range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 0) { const start = rect.top + (rect.height - size * 1.2) / 2; tops.push(start + size * 0.25); bottoms.push(start + size * 0.95); }
    }
    return { top: Math.min(...tops), bottom: Math.max(...bottoms) };
  };
  const column = (group) => { const side = group.closest(".today-side"); return side && getComputedStyle(side).display !== "contents" ? "side" : "main"; };
  const groups = [...document.querySelectorAll(".today-group")].filter((group) => group.offsetHeight > 0).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const names = [], rows = [];
  for (const where of ["main", "side"]) {
    let last = null;
    for (const group of groups.filter((one) => column(one) === where)) {
      const name = ink(group.querySelector(".today-name > span")), texts = [...group.querySelectorAll(".today-row .today-text, .today-brief")].filter((text) => text.offsetHeight > 0).map(ink);
      if (!texts.length) { last = null; continue; }
      if (last !== null) names.push([name.top - last, texts[0].top - name.bottom]);
      texts.slice(1).forEach((text, index) => rows.push(text.top - texts[index].bottom));
      last = texts.at(-1).bottom;
    }
  }
  return { names, rows: Math.max(...rows) };
}

for (const locale of ["zh", "en"]) {
  test(`Today in groups (${locale}): what waits beside the day on a wide page, first in one column on a narrow one`, async (t) => {
    const w = WORDS[locale];
    const world = throwawayWorld(t, "today-groups");
    const { home, base, op } = await world.serve({ modules: [todoModule] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    await op("todo.add", { title: w.loose, due: day(0) });
    await op("todo.add", { title: w.long, due: day(0) });
    for (const [n, ago] of [2, 12, 120, 130].entries()) await op("todo.add", { title: w.late[n], due: day(-ago) });
    for (const name of ["Buy milk", "Call Sam"]) openProposal(home.world, { title: `Add “${name}”?`, summary: `One todo: ${name}.`, now: Date.now(), steps: [{ op: "todo.add", input: { title: name }, preview: `Add the todo “${name}”` }] });

    const browser = await chrome(t);
    const shots = process.env.SHOTS;
    const open = async (width, height, phone = false) => {
      const page = await browser.newPage({ viewport: { width, height }, locale: locale === "zh" ? "zh-CN" : "en-US", serviceWorkers: "block", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      page.setDefaultTimeout(8000);
      await page.goto(`${base}/#p=core.today`);
      await page.locator(".today-group[data-g=todos]").waitFor();
      await page.locator(".today-group[data-g=wait]").waitFor();
      if (shots) await page.screenshot({ path: join(shots, `today-groups-${locale}-${width}.png`) });
      return page;
    };
    const boxOf = (page, group) => page.locator(`.today-group[data-g=${group}]`).boundingBox();

    // Wide (a page column of 820px or more): the first block on its sheet across both columns, then two columns. What
    // waits is to the right of the todos, starting just under the sheet with them, not above them.
    const wide = await open(1280, 900);
    const [todos, wait, head] = [await boxOf(wide, "todos"), await boxOf(wide, "wait"), await wide.locator(".today-head").boundingBox()];
    assert.ok(wait.x >= todos.x + todos.width, `what waits stands beside the day: ${JSON.stringify({ wait, todos })}`);
    assert.ok(head.x <= todos.x && head.x + head.width >= wait.x + wait.width, `the sheet lies across both columns: ${JSON.stringify(head)}`);
    const first = await wide.locator(".today-main > .today-group").first().boundingBox();
    assert.ok(wait.y >= head.y + head.height && wait.y - (head.y + head.height) < 32 && Math.abs(wait.y - first.y) < 2, `both columns start just under the sheet, on one line: ${JSON.stringify({ head, wait, first })}`);
    assert.equal(await wide.locator(".today-group[data-g=wait] .today-name > span").textContent(), w.waiting);
    assert.equal(await wide.locator(".today-group[data-g=todos] .today-name > span").textContent(), w.todos);
    // Overdue todos are rows under today's: the latest gone by first, three of them, the fourth counted.
    const rows = wide.locator(".today-group[data-g=todos] .today-row");
    const said = await rows.evaluateAll((list) => list.map((row) => `${row.querySelector(".today-when").textContent}|${row.querySelector(".today-text b").textContent}`));
    assert.deepEqual(said.slice(2), [`${w.ago[0]}|${w.late[0]}`, `${w.ago[1]}|${w.late[1]}`, `${w.ago[2]}|${w.late[2]}`, `|${w.more}`]);
    assert.deepEqual(said.slice(0, 2).map((row) => row.split("|")[1]), [w.loose, w.long], "today's todos with no hour come first, and take no hour's place");
    assert.deepEqual(await untidy(wide), []);
    const room = await wide.evaluate(spacing);
    assert.ok(room.names.length > 0 && room.names.every(([over, under]) => over >= 1.5 * under), `a group's name has 1.5 times the room over it that it has under it: ${JSON.stringify(room)}`);
    assert.ok(room.rows > 0 && room.names.every(([over]) => over >= 1.5 * room.rows), `groups stand 1.5 times further apart than their rows: ${JSON.stringify(room)}`);
    // Something more comes in: the day stays where it is.
    openProposal(home.world, { title: "Add “Book the train”?", summary: "One todo: Book the train.", now: Date.now(), steps: [{ op: "todo.add", input: { title: "Book the train" }, preview: "Add the todo “Book the train”" }] });
    await wide.getByText("Add “Book the train”?", { exact: true }).first().waitFor();
    assert.equal((await boxOf(wide, "todos")).y, todos.y, "the day did not move down");
    // The card that opens over the page: its heading is on its close button's line, and it is its own width.
    await wide.locator(".today-head .today-btn[data-solid]").click();
    await wide.locator(".today-pop .inbox-detail h2").waitFor();
    // The card grows as it opens: wait for that to end, and take the width it is laid out at, which the growing does not change.
    const card = await wide.locator(".today-pop").evaluate(async (pop) => {
      await Promise.all(document.getAnimations().filter((motion) => Number.isFinite(motion.effect?.getComputedTiming().endTime)).map((motion) => motion.finished.catch(() => {})));
      const middle = (element) => { const box = element.getBoundingClientRect(); return box.top + box.height / 2; };
      return { width: pop.offsetWidth, heading: middle(pop.querySelector(".inbox-detail h2")), close: middle(pop.querySelector(".ev-card-head button")) };
    });
    assert.ok(Math.abs(card.heading - card.close) <= 2, `the card's heading is on its close button's line: ${JSON.stringify(card)}`);
    assert.equal(card.width, 560, "the card is as wide as its own rule says");
    await wide.close();

    // A window too narrow for two columns, and a phone: one column, what waits first, then the todos.
    for (const [width, height, phone] of [[760, 800, false], [390, 780, true], [320, 700, true]]) {
      const page = await open(width, height, phone);
      const [below, above] = [await boxOf(page, "todos"), await boxOf(page, "wait")];
      assert.ok(above.y + above.height <= below.y + 0.5 && Math.abs(above.x - below.x) < 1, `${width}px: one column, what waits first: ${JSON.stringify({ above, below })}`);
      assert.deepEqual(await untidy(page), [], `${width}px`);
      const narrow = await page.evaluate(spacing);
      assert.ok(narrow.names.length > 0 && narrow.names.every(([over, under]) => over >= 1.5 * under), `${width}px: a group's name has 1.5 times the room over it that it has under it: ${JSON.stringify(narrow)}`);
      await page.locator(".today").evaluate((el) => { el.scrollTop = el.scrollHeight; });
      assert.deepEqual(await untidy(page), [], `${width}px, at the foot`);
      await page.close();
    }
  });
}

for (const locale of ["zh", "en"]) {
  test(`Today (${locale}): what waits and is in view is not also said over the page; a new one is lit where it lands`, async (t) => {
    const world = throwawayWorld(t, "today-quiet");
    const { home, base } = await world.serve({ modules: [todoModule] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const wait = (name) => openProposal(home.world, { title: `Add “${name}”?`, summary: `One todo: ${name}.`, now: Date.now(), steps: [{ op: "todo.add", input: { title: name }, preview: `Add the todo “${name}”` }] }).title;
    const first = wait("Buy milk");
    const browser = await chrome(t);
    const context = { viewport: { width: 1280, height: 900 }, locale: locale === "zh" ? "zh-CN" : "en-US", serviceWorkers: "block" };
    /** Long enough for Zirma to have come up, had it been going to (its hop, then the card). */
    const settle = (page) => page.waitForTimeout(1800);

    const today = await browser.newPage(context);
    today.setDefaultTimeout(8000);
    await today.goto(`${base}/#p=core.today`);
    await today.getByText(first, { exact: true }).first().waitFor();
    await settle(today);
    assert.equal(await today.locator(".says .speech").count(), 0, "already on the page: not said over it");
    assert.equal(await today.locator("[data-new]").count(), 0, "what was waiting when the page opened is not new");

    // One comes in while the page is open: it lands on the page, lit, and no card comes up.
    const second = wait("Call Sam");
    await today.getByText(second, { exact: true }).first().waitFor();
    await today.locator(`[data-new][data-notice-item]`).filter({ hasText: second }).waitFor();
    await settle(today);
    assert.equal(await today.locator(".says .speech").count(), 0, "a new one in view: not said over the page");
    assert.ok(await today.getByText(first, { exact: true }).first().isVisible(), "the earlier one is on the page still");
    if (process.env.SHOTS) await today.screenshot({ path: join(process.env.SHOTS, `today-quiet-${locale}.png`) });
    await today.close();

    // On a page that does not list what waits, Zirma still says a new one, once.
    const elsewhere = await browser.newPage(context);
    elsewhere.setDefaultTimeout(8000);
    await elsewhere.goto(`${base}/#p=core.automations`);
    await elsewhere.locator("main.page").waitFor();
    wait("Book the train");
    await elsewhere.locator(".says .speech").waitFor();
  });
}
