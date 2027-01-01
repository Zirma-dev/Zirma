/** The jots (docs/design/notes-jots.md §2, §3) on a real node with a throwaway folder. The sheet for today on the notes'
 * first page: a press on it opens the day with the cursor in it before the press is over, which is what brings up an
 * iPhone's keyboard, whatever the answers of the home node take. The contents and the page of a day: by month, the
 * newest first, a line a day; one row in the side and no day in Recent; a day's title is its date, with the days written
 * in before and after it at its foot. A day has a page once something is written in it and not before:
 * opened and left alone, nothing is made; two devices writing the same day make one page with both their words, and
 * words that could not be sent are not lost. A thousand days are read as they are scrolled to. In Chinese and English,
 * wide and at two phones' widths, light and dark.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build (SHOTS=<dir> keeps pictures). */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, settled, throwawayWorld } from "./browser.mjs";

/** The day it is in every window here. */
const NOW = new Date(2026, 11, 30, 21, 40);
const WORDS = {
  en: { jots: "Jots", recent: "Recent", today: "Today", write: "Write today", other: "Write another day", which: "Which day", go: "Write", hint: "Write something…", more: "More", month: ["December", "November", "December"], date: "December 30", old: "December 31, 2025", yesterday: "December 29",
    before: "Previous: December 28", none: "Each day you write is listed here", start: "Write something", on: "Keep writing" },
  zh: { jots: "小记", recent: "最近", today: "今天", write: "写今天", other: "写别的一天", which: "哪一天", go: "写这天", hint: "写点什么…", more: "更多", month: ["十二月", "十一月", "十二月"], date: "12月30日", old: "2025年12月31日", yesterday: "12月29日",
    before: "上一页：12月28日", none: "写下的每一天会列在这里", start: "写点什么", on: "接着写" },
};
const LONG = "Finished the lighthouse book, then read the last chapter twice more. It never says why the keeper stayed, and it is the better for that. ".repeat(3).trim();
const DAYS = {
  "2026-12-28": `${LONG}\n\nLent it to a neighbour.`,
  "2026-12-26": "# Run\n\nRan five kilometres, the knee held.",
  "2026-12-21": "Dumplings.",
  "2026-12-12": "![[bike.png]]",
  "2026-11-30": "Walked a lot this month, the soles are worn flat.",
  "2025-12-31": "Last day of the year, cleared the desk.",
};

/** A node on a folder with these days (`Jots/<date>.md`) and other files, and the way to open a window on it. */
async function node(t, name, locale, { days = DAYS, files = {} } = {}) {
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
const itemOf = (page) => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item"));
const atItem = (page, item) => page.waitForFunction((want) => new URLSearchParams(location.hash.slice(1)).get("item") === want, item);
/** Every two texts drawn on the open page that lie over each other, and what is wider than it. */
const clashes = (page) => page.locator(".nt-doc-wrap").evaluate((root) => {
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

for (const locale of ["en", "zh"]) for (const width of [1180, 390, 320]) {
  test(`Jots (${locale}, ${width}px): the contents by month, a day's page with the days beside it, and writing one that has none`, async (t) => {
    const dark = width === 390;
    const { at, root, open, text, w } = await node(t, "jots", locale, { files: { "Jots/Recipes": "Dumplings: 300 g flour.\n", "Pour-over": "15 g, 92 °C.\n" } });
    const shot = async (page, name) => { await settled(page); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `jots-${locale}-${width}-${name}.png`) }); };
    const page = await open(null, { width, dark });

    // Recent has the pages that are no day; the side has one row for the jots.
    await page.locator(".nt-row", { hasText: "Pour-over" }).waitFor();
    assert.deepEqual((await page.locator(".nt-row:not(:has(.nt-tag)) .nt-row-name").allTextContents()).sort(), [`${w.jots}/Recipes`, "Pour-over"].sort());
    const phone = width < 600;
    if (phone) await page.locator(".nt-only-narrow").first().click();
    const row = page.locator(".nt-node", { hasText: w.jots });
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator(".nt-tw, .nt-add").count(), 0, "it does not unfold, and no page is added to it from here");
    await shot(page, "side");
    await row.locator(".nt-node-main").click();
    await atItem(page, "Jots");

    // The contents: the months, the year where it changes, a line a day.
    const jots = page.locator(".nt-jots"), lines = jots.locator(".nt-jot");
    await lines.first().waitFor();
    assert.equal(await page.locator("textarea.nt-title").inputValue(), w.jots);
    assert.deepEqual(await jots.locator(".nt-jots-month").evaluateAll((all) => all.map((one) => [one.firstChild.data, one.querySelector("span")?.textContent])), [[w.month[0], "2026"], [w.month[1], null], [w.month[2], "2025"]].map(([a, b]) => [a, b ?? undefined]));
    assert.deepEqual(await lines.locator("time").evaluateAll((all) => all.map((one) => one.dateTime)), Object.keys(DAYS));
    assert.equal(await page.locator(".nt-kid").allTextContents().then((all) => all.join()), "Recipes", "a page under the jots that is no day");
    assert.equal(await page.locator(".nt-doc, .nt-start").count(), 0, "the jots' page says nothing itself, and has no empty line to say it on");
    assert.equal(await lines.nth(3).locator(".nt-row-kinds svg").count(), 1, "a day with only a picture");
    assert.equal(await lines.nth(3).locator(".nt-jot-words").count(), 0);
    const long = await lines.first().evaluate((line) => { const words = line.querySelector(".nt-jot-words"); return words.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(words).lineHeight); });
    assert.ok(Math.abs(long - 2) < 0.1, `two lines of a day's words, not ${long}`);
    await shot(page, "contents");
    assert.deepEqual(await clashes(page), []);
    // The button stands at the contents' edge; a month stands further from the one above it than its days from each other,
    // and a day than its two lines (style.md §7.2).
    const room = await jots.evaluate((sheet) => {
      const box = (one) => { const range = document.createRange(); range.selectNodeContents(one); return range.getBoundingClientRect(); };
      const day = [...sheet.querySelectorAll(".nt-jot")], months = [...sheet.querySelectorAll(".nt-jots-month")];
      return { edge: document.querySelector(".nt-jots-today").getBoundingClientRect().right - sheet.getBoundingClientRect().right,
        inside: box(day[1].querySelector("small")).top - box(day[1].querySelector("time").firstChild).bottom,
        days: day[2].getBoundingClientRect().top - day[1].getBoundingClientRect().bottom + 2 * Number.parseFloat(getComputedStyle(day[1]).paddingTop),
        head: day[4].getBoundingClientRect().top - months[1].getBoundingClientRect().bottom + Number.parseFloat(getComputedStyle(day[4]).paddingTop),
        months: months[1].getBoundingClientRect().top - day[3].getBoundingClientRect().bottom + Number.parseFloat(getComputedStyle(day[3]).paddingTop) };
    });
    t.diagnostic(JSON.stringify(room));
    assert.ok(Math.abs(room.edge) < 1, `the button is ${room.edge}px off the contents' edge`);
    assert.ok(room.months >= 1.5 * room.days && room.months >= 1.5 * room.head && room.days >= 1.5 * Math.max(room.inside, 1), JSON.stringify(room));

    // A day: its title is its date and no field; at its foot the days written in, the others stepped over.
    await lines.nth(1).click();
    await atItem(page, "Jots/2026-12-26");
    await page.locator(".nt-doc").getByText("the knee held").waitFor();
    assert.equal(await page.locator(".nt-title").count(), 0);
    assert.deepEqual(clean(await page.locator(".nt-steps button").allTextContents()), locale === "en" ? ["December 21", "December 28"] : ["12月21日", "12月28日"]);
    assert.deepEqual(await clashes(page), []);
    await shot(page, "day");
    await page.locator(".nt-step.nt-next").click();
    await atItem(page, "Jots/2026-12-28");
    await page.locator(".nt-back").click();
    await atItem(page, "Jots");
    await lines.first().waitFor();

    // Today: a blank sheet, and no page until something is written on it.
    const today = page.getByRole("button", { name: w.write, exact: true });
    await today.click();
    await atItem(page, "Jots/2026-12-30");
    await page.locator(".nt-day-title").waitFor();
    assert.match(await page.locator(".nt-day-title").textContent(), new RegExp(`^${w.date}`));
    await page.waitForFunction((hint) => getComputedStyle(document.querySelector(".nt-doc > :first-child"), "::before").content === JSON.stringify(hint), w.hint);
    assert.equal(await page.locator(".nt-start").count(), 0);
    assert.equal(await page.getByRole("button", { name: w.more, exact: true }).count(), 0, "nothing to be done with a page that is not there");
    await page.waitForFunction(() => document.activeElement?.classList.contains("nt-doc"));
    assert.deepEqual(await clashes(page), []);
    await shot(page, "blank");
    await page.locator(".nt-back").click();
    await lines.first().waitFor();
    assert.ok(!existsSync(at("Jots/2026-12-30")), "opened and left alone, nothing is made");
    await today.click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("nt-doc"));
    await page.keyboard.type("Split the mint.");
    await page.keyboard.press("Enter");
    await until(() => existsSync(at("Jots/2026-12-30")));
    await page.getByRole("button", { name: w.more, exact: true }).waitFor();
    // Written on after the page was made: the same editor, the cursor where it was, on the empty line.
    await page.keyboard.type("Three pots.");
    await until(() => text("Jots/2026-12-30").includes("Three"));
    assert.equal(text("Jots/2026-12-30"), "Split the mint.\n\nThree pots.\n");
    assert.equal(await page.locator(".nt-banner").count(), 0);
    await page.locator(".nt-back").click();
    const now = lines.first();
    await now.getByText("Split the mint.").waitFor();
    assert.equal(await now.locator("small").textContent(), w.today);

    // Another day, by its date, from the menu: shut by Escape, and opened only by its button.
    await page.getByRole("button", { name: w.more, exact: true }).click();
    await page.getByRole("menuitem", { name: w.other }).click();
    const which = page.getByLabel(w.which);
    assert.equal(await which.inputValue(), "2026-12-29", "yesterday, until another is picked");
    assert.equal(await which.getAttribute("max"), "2026-12-30");
    await shot(page, "which");
    await page.keyboard.press("Escape");
    await which.waitFor({ state: "detached" });
    await page.getByRole("button", { name: w.more, exact: true }).click();
    await page.getByRole("menuitem", { name: w.other }).click();
    await which.fill("2025-12-30");
    assert.equal(await itemOf(page), "Jots");
    await page.getByRole("button", { name: w.go, exact: true }).click();
    await atItem(page, "Jots/2025-12-30");
    await page.waitForFunction(() => document.activeElement?.classList.contains("nt-doc"));
    await page.keyboard.type("Late, but written.");
    await until(() => existsSync(at("Jots/2025-12-30")));
    assert.deepEqual(readdirSync(join(root, "Jots")).filter((name) => /^20/.test(name)).length, Object.keys(DAYS).length + 2);
  });
}
const clean = (all) => all.map((one) => one.trim());
/** Presses what `selector` finds and says, before the press is over, whether the cursor is in the words of a day that is
 * drawn, and on which of its lines. */
const pressed = (page, selector) => page.evaluate((what) => {
  document.querySelector(what).click();
  const doc = document.activeElement, { anchorNode } = getSelection();
  const line = doc?.classList.contains("nt-doc") ? [...doc.children].findIndex((one) => one.contains(anchorNode)) : -1;
  return { title: document.querySelector(".nt-day-title")?.firstChild.data ?? null, line, lines: doc?.children.length, empty: line >= 0 && !doc.children[line].textContent };
}, selector);

for (const locale of ["en", "zh"]) for (const width of [1180, 390, 320]) {
  test(`Jots (${locale}, ${width}px): today's sheet on the first page, written in with one press, and back to it`, async (t) => {
    const today = `${LONG} ${LONG}\n\nThe last thing thought of today.`;
    const { at, open, text, w } = await node(t, "jots-home", locale, { days: { ...DAYS, "2026-12-30": today }, files: { "Pour-over": "15 g, 92 °C.\n" } });
    const shot = async (page, name) => { await settled(page); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `jots-${locale}-${width}-${name}.png`) }); };
    const page = await open(null, { width, dark: width === 320 });
    const sheet = page.locator(".nt-today"), words = sheet.locator(".nt-today-words");
    await words.getByText("The last thing thought of today.").waitFor();
    await page.locator(".nt-row", { hasText: "Pour-over" }).waitFor();
    assert.equal(await sheet.locator("h2").evaluate((one) => one.firstChild.data), w.date);
    assert.equal(await sheet.locator(".nt-today-on").textContent(), w.on);
    await shot(page, "home");
    assert.deepEqual(await clashes(page), []);
    // Five lines of the day at most, its last ones, none cut through; and the sheet is what is seen first.
    const seen = await page.evaluate(() => {
      const box = (one) => document.querySelector(one).getBoundingClientRect(), size = (one) => Number.parseFloat(getComputedStyle(document.querySelector(one)).fontSize);
      const words = document.querySelector(".nt-today-words"), last = words.lastElementChild.getBoundingClientRect(), line = Number.parseFloat(getComputedStyle(words).lineHeight);
      const sheet = box(".nt-today"), recent = box(".nt-recent-head .nt-title-static"), day = box(".nt-day h3");
      return { lines: (words.getBoundingClientRect().height - Number.parseFloat(getComputedStyle(words).rowGap)) / line, foot: Math.abs(last.bottom - words.getBoundingClientRect().bottom), cut: words.hasAttribute("data-cut"),
        date: size(".nt-today h2"), heading: size(".nt-recent-head .nt-title-static"), apart: recent.top - sheet.bottom, under: day.top - recent.bottom, wide: sheet.width - box(".nt-recent").width };
    });
    t.diagnostic(JSON.stringify(seen));
    assert.ok(Math.abs(seen.lines - 5) < 0.05 && seen.foot < 1 && seen.cut, JSON.stringify(seen));
    assert.ok(seen.date > seen.heading && Math.abs(seen.wide) < 1, JSON.stringify(seen));
    assert.ok(seen.apart >= 1.5 * seen.under, `Recent stands apart from the sheet: ${JSON.stringify(seen)}`);

    // One press: the day is there and the cursor in it, on a line of its own after the last words. Left alone, the file
    // stays as it is.
    const before = readFileSync(at("Jots/2026-12-30"), "utf8");
    assert.deepEqual(await pressed(page, ".nt-today-open"), { title: w.date, line: 2, lines: 3, empty: true });
    await atItem(page, "Jots/2026-12-30");
    await shot(page, "written");
    await page.locator(".nt-back").click();
    await sheet.waitFor();
    assert.equal(await itemOf(page), null, "up is back to the page it was opened from");
    await page.locator(".nt-going").waitFor({ state: "detached" });
    await page.waitForTimeout(800);
    assert.equal(readFileSync(at("Jots/2026-12-30"), "utf8"), before);

    await pressed(page, ".nt-today-open");
    await page.keyboard.type("One more thing.");
    await page.locator(".nt-back").click();
    await words.getByText("One more thing.").waitFor();
    assert.ok(text("Jots/2026-12-30").endsWith("thought of today.\n\nOne more thing.\n"), text("Jots/2026-12-30").slice(-80));

    // The way to the contents, and from there to the day: up is the contents now.
    await sheet.getByRole("button", { name: w.jots, exact: true }).click();
    await atItem(page, "Jots");
    await page.locator(".nt-jot").first().waitFor();
    await page.waitForTimeout(100);
    assert.deepEqual(await pressed(page, ".nt-jots-today"), { title: w.date, line: 3, lines: 4, empty: true });
    await page.locator(".nt-back").click();
    await atItem(page, "Jots");
  });
}

test("Jots: the very first one is written from the first page, and makes the page they are under", async (t) => {
  const { open, text, root, w } = await node(t, "jots-first", "zh", { days: {}, files: { "Pour-over": "15 g, 92 °C.\n" } });
  rmdirSync(join(root, "Jots"));
  const page = await open(null, { width: 390 }), sheet = page.locator(".nt-today");
  await sheet.waitFor();
  assert.equal(await sheet.locator(".nt-today-on").textContent(), w.start);
  assert.equal(await sheet.locator(".nt-today-jots, .nt-today-words").count(), 0, "there are no contents to go to yet");
  assert.deepEqual(await pressed(page, ".nt-today-open"), { title: w.date, line: 0, lines: 1, empty: true });
  assert.equal(await page.locator(".nt-crumb").count(), 0);
  await page.waitForTimeout(600);
  assert.ok(!existsSync(join(root, "Jots")), "opened, nothing is made");
  await page.keyboard.type("Dumplings.");
  await until(() => existsSync(join(root, "Jots", "2026-12-30.md")));
  assert.equal(text("Jots/2026-12-30"), "Dumplings.\n");
  await page.locator(".nt-crumb", { hasText: w.jots }).waitFor();
  await page.keyboard.type(" Six of them.");
  await page.locator(".nt-back").click();
  await sheet.locator(".nt-today-words").getByText("Dumplings. Six of them.").waitFor();
  await sheet.getByRole("button", { name: w.jots, exact: true }).waitFor();
  assert.equal(text("Jots/2026-12-30"), "Dumplings. Six of them.\n");
});

test("Jots: with every answer three seconds late, one press still puts the cursor in the day, and no word is lost", async (t) => {
  for (const some of [true, false]) {
    const { open, text, at } = await node(t, "jots-slow", "en", { days: some ? { ...DAYS, "2026-12-30": "Split the mint." } : DAYS });
    const page = await open(null, { width: 390 });
    await page.locator(".nt-today").waitFor();
    if (some) await page.locator(".nt-today-words").getByText("Split the mint.").waitFor();
    await page.waitForTimeout(300);
    await page.route("**/api/**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 3000)); await route.fallback().catch(() => {}); });
    const { title, line, empty } = await pressed(page, ".nt-today-open");
    assert.deepEqual({ title, line, empty }, { title: "December 30", line: some ? 1 : 0, empty: true });
    await page.keyboard.type("Three pots.", { delay: 60 });
    // The day's own answer has come, and the save's: the cursor is where it was.
    await page.waitForTimeout(3600);
    await page.keyboard.type(" Or four.");
    await until(() => existsSync(at("Jots/2026-12-30")) && text("Jots/2026-12-30").includes("four"), 12_000);
    assert.equal(text("Jots/2026-12-30"), `${some ? "Split the mint.\n\n" : ""}Three pots. Or four.\n`);
    assert.equal(await page.locator(".nt-banner").count(), 0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("Jots: back from a day and in it again before the home node has answered: the sheet says what was just written, and it is written on from there", async (t) => {
  const { open, text } = await node(t, "jots-again", "en");
  const page = await open(null, { width: 390 }), words = page.locator(".nt-today-words");
  await page.locator(".nt-today").waitFor();
  // What is saved lands at once; what is read takes a second and a half.
  await page.route(/\/api\/(queries|state)/, async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.fallback().catch(() => {}); });
  const said = [];
  for (const one of ["Split the mint.", "Three pots.", "Or four."]) {
    assert.deepEqual(await pressed(page, ".nt-today-open"), { title: "December 30", line: said.length, lines: said.length + 1, empty: true });
    await page.keyboard.type(one);
    await page.locator(".nt-back").click();
    await page.locator(".nt-today").waitFor();
    said.push(one);
    assert.deepEqual(await words.locator("p").allTextContents(), said);
  }
  assert.equal(text("Jots/2026-12-30"), `${said.join("\n\n")}\n`);
  await page.waitForTimeout(3500);
  assert.deepEqual(await words.locator("p").allTextContents(), said);
  assert.equal(await page.locator(".nt-banner").count(), 0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Jots: a day that ends in a line across, a list or code is written on under it", async (t) => {
  for (const end of ["---", "- three pots", "```\nmint\n```"]) {
    const { open, text } = await node(t, "jots-end", "en", { days: { ...DAYS, "2026-12-30": `Split the mint.\n\n${end}` } });
    const page = await open(null, { width: 390 });
    await page.locator(".nt-today-words").getByText("Split the mint.").waitFor();
    assert.equal((await pressed(page, ".nt-today-open")).empty, true, end);
    await page.keyboard.type("Rain.");
    await until(() => /Rain/.test(text("Jots/2026-12-30")));
    assert.equal(text("Jots/2026-12-30"), `Split the mint.\n\n${end}\n\nRain.\n`);
  }
});

test("Jots: words from another device come in above the empty line a day was opened with", async (t) => {
  const { open, text } = await node(t, "jots-line", "en", { days: { ...DAYS, "2026-12-30": "Split the mint." } });
  const phone = await open(null, { width: 390 }), mac = await open("Jots/2026-12-30");
  await phone.locator(".nt-today-words").getByText("Split the mint.").waitFor();
  assert.equal((await pressed(phone, ".nt-today-open")).line, 1);
  await mac.locator(".nt-doc").getByText("Split the mint.").click();
  await mac.keyboard.press("End");
  await mac.keyboard.press("Enter");
  await mac.keyboard.type("From the Mac.");
  await phone.locator(".nt-doc").getByText("From the Mac.").waitFor();
  await phone.keyboard.type("From the phone.");
  await until(() => /phone/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "Split the mint.\n\nFrom the Mac.\n\nFrom the phone.\n");
  // And again, the phone on a new line of its own under what it wrote.
  await phone.keyboard.press("Enter");
  await mac.locator(".nt-doc").getByText("From the phone.").waitFor();
  await mac.locator(".nt-doc").getByText("Split the mint.").click();
  await mac.keyboard.press("End");
  await mac.keyboard.type(" Three pots.");
  await phone.locator(".nt-doc").getByText("Three pots.").waitFor();
  await phone.keyboard.type("Last.");
  await until(() => /Last/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "Split the mint. Three pots.\n\nFrom the Mac.\n\nFrom the phone.\n\nLast.\n");
  assert.equal(await phone.locator(".nt-banner").count(), 0);
});

for (const [locale, width] of [["zh", 390], ["en", 1180]]) test(`Jots (${locale}, ${width}px): Settings take today off the first page, and keep the days under another page`, async (t) => {
  const { open, text, w } = await node(t, "jots-set", locale, { files: { Diary: "Kept by hand before.\n", "Diary/2026-12-29": "An old day.\n", "Pour-over": "15 g.\n" } });
  const page = await open(null, { width });
  await page.locator(".nt-today").waitFor();
  const settings = async () => { await page.evaluate(() => { location.hash = "p=core.settings"; }); await page.locator("#set-tab-notes").click(); };
  await settings();
  const group = page.locator(".set-group", { has: page.locator("#settings-notes-jots") });
  await group.waitFor();
  const where = group.getByRole("combobox");
  assert.equal((await where.textContent()).trim(), w.jots);
  await group.scrollIntoViewIfNeeded();
  await settled(page);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `jots-${locale}-${width}-settings.png`) });
  await where.click();
  assert.deepEqual(clean(await page.getByRole("option").allTextContents()).sort(), ["Diary", "Diary / 2026-12-29", w.jots, "Pour-over"].sort(), "no day of the jots is offered");
  await page.getByRole("option", { name: "Diary", exact: true }).click();
  await until(async () => (await where.textContent()).trim() === "Diary");
  const home = async () => { await page.evaluate(() => { location.hash = "p=note.list"; }); await page.locator(".nt-recent-head").waitFor(); };
  await home();
  await page.locator(".nt-today").getByRole("button", { name: "Diary", exact: true }).waitFor();
  await pressed(page, ".nt-today-open");
  await page.keyboard.type("A new day.");
  await until(() => { try { return /A new day/.test(text("Diary/2026-12-30")); } catch { return false; } });
  await settings();
  await group.getByRole("switch").click();
  await group.locator('[role="switch"][aria-checked="false"]').waitFor();
  await home();
  assert.equal(await page.locator(".nt-today").count(), 0);
  assert.equal(await page.locator("h1.nt-title-static").count(), 1, "Recent is the page's own heading again");
});

test("Jots: with less motion asked for, the day and the sheet are there at once", async (t) => {
  const { open } = await node(t, "jots-still", "en", { days: { ...DAYS, "2026-12-30": "Split the mint." } });
  const page = await open(null, { width: 390 }), moving = () => page.evaluate(() => [...document.querySelectorAll(".nt-scroll")].flatMap((one) => one.getAnimations()).length);
  const sheet = page.locator(".nt-today");
  await sheet.waitFor();
  await pressed(page, ".nt-today-open");
  assert.equal(await moving(), 1, "the sheet grows into the day");
  await settled(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".nt-back").click();
  await sheet.waitFor();
  assert.equal(await page.locator(".nt-going").count(), 0);
  await pressed(page, ".nt-today-open");
  assert.equal(await moving(), 0);
});
async function until(done, ms = 6000) {
  const end = Date.now() + ms;
  while (!await done()) { assert.ok(Date.now() < end, `not in ${ms} ms: ${done}`); await new Promise((resolve) => setTimeout(resolve, 40)); }
}

test("Jots: a day written on two devices is one page with both their words", async (t) => {
  const { open, text, at, w } = await node(t, "jots-two", "en");
  const [phone, mac] = await Promise.all([open("Jots/2026-12-30", { width: 390 }), open("Jots/2026-12-30")]);
  for (const page of [phone, mac]) await page.locator(".nt-day-title").waitFor();
  // Nothing typed here yet: what the other wrote comes in.
  await mac.locator(".nt-doc").click();
  await mac.keyboard.type("From the Mac.");
  await phone.locator(".nt-doc").getByText("From the Mac.").waitFor();
  // On a day neither has a page for, both are half-way through a word when the first of them is saved.
  await Promise.all([phone, mac].map(async (page) => { await page.evaluate(() => { location.hash = "p=note.list&item=Jots%2F2026-12-29"; }); await page.locator(".nt-day-title", { hasText: w.yesterday }).waitFor(); await page.locator(".nt-doc").click(); }));
  await Promise.all([phone.keyboard.type("Rain on the phone."), mac.keyboard.type("Rain on the Mac.")]);
  await until(() => existsSync(at("Jots/2026-12-29")) && /phone/.test(text("Jots/2026-12-29")) && /Mac/.test(text("Jots/2026-12-29")));
  for (const page of [phone, mac]) for (const words of ["Rain on the phone.", "Rain on the Mac."]) await page.locator(".nt-doc").getByText(words).waitFor();
  assert.equal(text("Jots/2026-12-29").match(/Rain/g).length, 2, "nothing is there twice");
  // Gone on with, on both, and still both.
  await phone.keyboard.type(" Still raining.");
  await until(() => /Still raining/.test(text("Jots/2026-12-29")));
  await mac.locator(".nt-doc").getByText("Still raining.").waitFor();
  assert.equal(text("Jots/2026-12-29").match(/Rain/g).length, 2);
  for (const page of [phone, mac]) assert.equal(await page.locator(".nt-banner").count(), 0);
});

test("Jots: first words that did not get through, or whose answer was lost, are there once", async (t) => {
  const { open, text, at } = await node(t, "jots-lost", "en");
  const page = await open("Jots/2026-12-30");
  await page.locator(".nt-day-title").waitFor();
  // Not reached at all: left for another page, the words are held and written from there.
  let refuse = true;
  await page.route("**/api/notes/day", (route) => (refuse ? route.abort() : route.fallback()));
  await page.locator(".nt-doc").click();
  await page.keyboard.type("Not reached.");
  await page.evaluate(() => { location.hash = "p=note.list&item=Jots"; });
  await page.locator(".nt-jot").first().waitFor();
  assert.ok(!existsSync(at("Jots/2026-12-30")));
  // Opened again before they were: they are in it.
  await page.evaluate(() => { location.hash = "p=note.list&item=Jots%2F2026-12-30"; });
  await page.locator(".nt-doc").getByText("Not reached.").waitFor();
  refuse = false;
  await page.locator(".nt-doc").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Now it is.");
  await until(() => existsSync(at("Jots/2026-12-30")) && /Now it is/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "Not reached. Now it is.\n");
  await page.unroute("**/api/notes/day");

  // Written, and the answer lost on the way.
  let lose = true;
  await page.route("**/api/notes/day", async (route) => { if (!lose) return route.fallback(); lose = false; await route.fetch(); return route.abort(); });
  await page.evaluate(() => { location.hash = "p=note.list&item=Jots%2F2026-12-27"; });
  await page.locator(".nt-day-title", { hasText: "December 27" }).waitFor();
  await page.locator(".nt-doc").click();
  await page.keyboard.type("Written once");
  await until(() => existsSync(at("Jots/2026-12-27")));
  await page.keyboard.type(", and gone on with.");
  await until(() => /gone on/.test(text("Jots/2026-12-27")));
  assert.equal(text("Jots/2026-12-27"), "Written once, and gone on with.\n");
  assert.equal(await page.locator(".nt-banner").count(), 0);
});

test("Jots: the page the days are under is renamed while a day with no page is written; its own words stand above the contents", async (t) => {
  const { open, op, text, at, root, read } = await node(t, "jots-renamed", "zh", { files: { Jots: "A line a day.\n" } });
  const page = await open("Jots");
  // Its own words, in an editor no taller than they are, then the days.
  await page.locator(".nt-doc").getByText("A line a day.").waitFor();
  await page.locator(".nt-jot").first().waitFor();
  const [own, first] = await page.evaluate(() => [".nt-doc", ".nt-jots"].map((one) => document.querySelector(one).getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
  assert.ok(first.top - own.bottom >= 16 && first.top - own.bottom < 60, `the contents follow its words at ${first.top - own.bottom}px`);
  // The name shown is the jots' own in Chinese; pressed and left as it is, the file keeps the one it has.
  const title = page.locator("textarea.nt-title");
  await title.click();
  await title.blur();
  await page.waitForTimeout(300);
  assert.ok(existsSync(at("Jots")));

  await page.getByRole("button", { name: "写今天" }).click();
  await page.waitForFunction(() => document.activeElement?.classList.contains("nt-doc") && document.querySelector(".nt-day-title"));
  await op("note.move", { id: "Jots", title: "Days" });
  await atItem(page, "Days/2026-12-30");
  await page.keyboard.type("Where it is now.");
  await until(() => existsSync(at("Days/2026-12-30")));
  assert.equal(text("Days/2026-12-30"), "Where it is now.\n");
  assert.ok(!existsSync(join(root, "Jots")));
  await page.locator(".nt-back").click();
  await atItem(page, "Days");
  assert.equal(await title.inputValue(), "Days", "given a name of the user's, it goes by that");
  // The folder renamed in the Finder with the contents open.
  renameSync(at("Days"), at("Daybook"));
  renameSync(join(root, "Days"), join(root, "Daybook"));
  await read();
  await page.locator(".nt-node", { hasText: "Daybook" }).waitFor();
});

test("Jots: a thousand days are read as they are scrolled to, and the contents open again where they were left", async (t) => {
  const days = {};
  for (let i = 1; i <= 1000; i++) {
    const date = new Date(Date.UTC(2026, 11, 30 - i)).toISOString().slice(0, 10);
    days[date] = `Day ${i}. ${i % 3 ? "Rain, and the last of the photographs sorted." : LONG}`;
  }
  const { open } = await node(t, "jots-many", "en", { days });
  const page = await open("Jots", { width: 390 });
  const lines = page.locator(".nt-jot");
  await lines.first().waitFor();
  assert.equal(await lines.count(), 120, "a part of them at first");
  // Back from a day in sight from the top, they stay at the top, also in the little room a phone's keyboard leaves.
  await page.setViewportSize({ width: 390, height: 560 });
  await lines.nth(2).click();
  await page.locator(".nt-day-title").waitFor();
  await page.locator(".nt-back").click();
  await lines.nth(2).waitFor();
  await settled(page);
  assert.equal(await page.locator(".nt-scroll").evaluate((scroller) => scroller.scrollTop), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  // Scrolled to the end, a screen's third a frame. What is asked of is the page's own work, in processor time: how long a
  // frame takes to come is the machine's as well, and one without a graphics card (CI) draws every pixel by itself.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  const work = async () => (await cdp.send("Performance.getMetrics")).metrics.find((one) => one.name === "TaskDuration").value * 1000;
  const before = await work();
  const frames = await page.locator(".nt-scroll").evaluate(async (scroller) => {
    const took = [];
    let last = performance.now(), still = 0;
    while (still < 30) {
      const before = scroller.scrollTop;
      scroller.scrollTop += 260;
      await new Promise((next) => requestAnimationFrame(next));
      const now = performance.now();
      took.push(now - last);
      last = now;
      still = scroller.scrollTop === before ? still + 1 : 0;
    }
    return took.sort((a, b) => a - b);
  });
  const each = (await work() - before) / frames.length;
  assert.equal(await lines.count(), 1000);
  const at = (share) => frames[Math.floor(frames.length * share)].toFixed(1);
  t.diagnostic(`${frames.length} frames, ${each.toFixed(1)} ms of work each; they came in ${at(0.5)} ms (half of them), ${at(0.95)} ms (95%), ${frames.at(-1).toFixed(1)} ms (the longest)`);
  assert.ok(each < 12, `it scrolls smoothly: ${each.toFixed(1)} ms of work a frame, of the 16 there are`);
  assert.equal(new Set(await lines.locator("time").evaluateAll((all) => all.map((one) => one.dateTime))).size, 1000, "every day once");

  // A day far down, and back: read as far as it, and in sight.
  const far = lines.nth(700), date = await far.locator("time").getAttribute("datetime");
  await far.click();
  await atItem(page, `Jots/${date}`);
  await page.locator(".nt-day-title").waitFor();
  await page.locator(".nt-back").click();
  const back = page.locator(`.nt-jot:has(time[datetime="${date}"])`);
  await back.waitFor();
  await page.waitForFunction((day) => {
    const box = document.querySelector(`.nt-jot time[datetime="${day}"]`)?.getBoundingClientRect();
    return box && box.top > 60 && box.bottom < innerHeight - 60;
  }, date);
});

test("Jots: a picture is the first thing put on a day with no page", async (t) => {
  const { open, at, text } = await node(t, "jots-picture", "en");
  const page = await open("Jots/2026-12-30", { width: 390 });
  await page.locator(".nt-day-title").waitFor();
  await page.locator(".nt-doc").click();
  await page.locator(".nt-doc").evaluate((doc, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], "Harbour.png", { type: "image/png" }));
    doc.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, (await sharp({ create: { width: 320, height: 200, channels: 3, background: "#ad8d77" } }).png().toBuffer()).toString("base64"));
  await until(() => existsSync(at("Jots/2026-12-30")));
  await page.waitForFunction(() => document.querySelector('.nt-embed img[alt="Harbour.png"]')?.naturalWidth > 0);
  // And words under it.
  await page.keyboard.press("Enter");
  await page.keyboard.type("Low tide.");
  await until(() => /Low tide/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "![[Harbour.png]]\n\nLow tide.\n");
  await page.locator(".nt-back").click();
  assert.equal(await page.locator(".nt-jot").first().locator(".nt-jot-words").textContent(), "Low tide.", "its words, not the file's name");
});

test("Jots: with nothing written there is no way to them yet; emptied, the contents say what will be there", async (t) => {
  const { open, op, w } = await node(t, "jots-none", "en", { days: {}, files: { Plain: "Words.\n" } });
  const page = await open(null);
  await page.locator(".nt-row", { hasText: "Plain" }).waitFor();
  await op("note.create", { title: "Diary" });
  await op("note.jots", { page: "Diary" });
  await page.locator(".nt-node", { hasText: "Diary" }).locator(".nt-node-main").click();
  assert.equal(await page.locator(".nt-jots-none").textContent(), w.none);
});
