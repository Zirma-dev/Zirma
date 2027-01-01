/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/notes-outline.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). The headings of a long note at the page's
 * right edge: nothing at rest, short lines while it scrolls or the pointer is near, the list when the pointer rests on
 * them, and a press goes there with the cursor left in the words. A short note has none; a narrow page has the list in
 * its ··· menu. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, settled, throwawayWorld } from "./browser.mjs";

const NAMES = { en: { outline: "Contents", more: "More", history: "History" }, zh: { outline: "目录", more: "更多", history: "历史" } };
const HEADING = ".nt-doc > :is(h2, h3, h4)";
const LONG_NAME = "Why the spring tide does not come on the very day of the full moon but later";
const WORDS = "A line of words under its heading, long enough to wrap in the column it is in, and then some more after that. ".repeat(3);
/** Eight parts of three headings, starting at ##: 24 in all. */
const body = Array.from({ length: 8 }, (_, part) => [`## Part ${part + 1}`, WORDS, `### ${part === 3 ? LONG_NAME : `Idea ${part + 1}`}`, WORDS, `### Case ${part + 1}`, WORDS]).flat().join("\n\n");

async function notes(t, locale) {
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, "notes-outline");
  const { home, base, op } = await serve({ modules: [createNotesModule({ defaultRoot: join(dataDir, "Notes") })] });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  await op("note.create", { title: "Tides", body });
  await op("note.create", { title: "Short", body: "## One\n\nSee [[#Three]].\n\n## Two\n\nB.\n\n## Three\n\nC." });
  const open = async (title, options) => {
    const page = await browser.newPage({ locale: locale === "en" ? "en-US" : "zh-CN", ...options });
    page.setDefaultTimeout(5000);
    await page.goto(`${base}/#p=note.list&item=${title}`);
    await page.locator(HEADING).first().waitFor();
    return page;
  };
  const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, `notes-outline-${locale}-${name}.png`) });
  return { open, shot };
}

const opacity = (locator) => locator.evaluate((one) => Number(getComputedStyle(one).opacity));
/** Where a heading that was gone to should stand: this far below the top of the page's words. */
const LANDS = 24;
/** How far a heading stands below the top of the page's words, once it has come to rest where it should, or after five
 * seconds. (A page that has not moved for a moment may not have begun to: on a slow machine the scroll starts late.) */
const below = (page, words) => page.evaluate(async ({ words, lands }) => {
  const scroller = document.querySelector(".nt-scroll");
  const heading = [...document.querySelectorAll(".nt-doc > :is(h2, h3, h4)")].find((one) => one.textContent === words);
  let at = NaN;
  for (let there = 0, end = performance.now() + 5000; there < 3 && performance.now() < end;) {
    at = Math.round(heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    there = at === lands ? there + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return at;
}, { words, lands: LANDS });
/** Until the page is at its end. */
const atEnd = (page) => page.waitForFunction(() => { const one = document.querySelector(".nt-scroll"); return one.scrollTop + one.clientHeight >= one.scrollHeight - 2; });
/** The words of the blocks lit now. */
const lit = (page) => page.evaluate(() => [...document.querySelectorAll(".nt-doc > *")].filter((one) => one.getAnimations().some((motion) => motion.id === "flash")).map((one) => one.textContent));
const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const locale of ["en", "zh"]) {
  test(`Notes (${locale}): a long note's headings come up at its right edge and go to their place`, async (t) => {
    const { open, shot } = await notes(t, locale);
    const page = await open("Tides", { viewport: { width: 1360, height: 820 } });
    const lines = page.getByRole("button", { name: NAMES[locale].outline }), list = page.locator(".nt-outline-list");
    await lines.waitFor({ state: "attached" });

    // At rest nothing shows; while the page scrolls the lines do, and go again.
    assert.equal(await opacity(lines), 0);
    assert.equal(await lines.locator("i").count(), 24);
    const words = await page.locator(".nt-text").boundingBox();
    await page.mouse.move(words.x + 200, words.y + 200);
    await page.mouse.wheel(0, 900);
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".nt-outline-lines")).opacity === "1");
    await shot(page, "scrolling");
    assert.equal(await lines.locator("[data-now]").count(), 1);
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".nt-outline-lines")).opacity === "0");

    // Near the edge they come up too. Passing over them opens nothing; resting on them does.
    const at = await lines.boundingBox(), middle = at.y + at.height / 2;
    await page.mouse.move(at.x - 30, middle);
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".nt-outline-lines")).opacity === "1");
    await page.mouse.move(at.x + 9, middle);
    await page.mouse.move(at.x + at.width + 5, middle);
    await page.waitForTimeout(300);
    assert.equal(await list.count(), 0, "passed over on the way to the scrollbar");
    await page.mouse.move(at.x + 9, middle);
    await list.waitFor();
    await settled(list);
    await shot(page, "open");
    const rows = list.locator(".nt-outline-row");
    assert.equal(await rows.count(), 24);
    assert.equal(await rows.first().getAttribute("data-level"), "1", "a page that starts at ## starts at the first level");
    assert.ok(await list.evaluate((one) => [...one.children].every((row, index, all) => row.offsetHeight === all[0].offsetHeight && (!index || row.offsetTop >= all[index - 1].offsetTop + all[index - 1].offsetHeight))), "a line each, none over another");

    // A press goes there and lights it; the list stays, and the cursor is still in the words. Off it, the list shuts.
    await page.locator(".nt-doc p").nth(4).evaluate((one) => { const range = document.createRange(); range.setStart(one.firstChild, 3); document.querySelector(".nt-doc").focus(); getSelection().removeAllRanges(); getSelection().addRange(range); });
    await rows.filter({ hasText: LONG_NAME }).click();
    assert.deepEqual(await lit(page), [LONG_NAME]);
    assert.equal(await below(page, LONG_NAME), LANDS);
    assert.equal(await list.locator("[aria-current]").textContent(), LONG_NAME);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("nt-doc")), true, "the cursor stays in the words");
    await page.mouse.move(words.x + 200, middle);
    await list.waitFor({ state: "detached" });

    // The last heading cannot come to the top, but it is the one gone to.
    await page.mouse.move(at.x + 9, middle);
    await rows.last().click();
    await atEnd(page);
    assert.equal(await list.locator("[aria-current]").textContent(), "Case 8");
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });

    // By keys: Enter opens it at the heading being read, the arrows go through it, Escape gives the lines back.
    await page.mouse.move(words.x + 200, middle);
    await lines.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.classList.contains("nt-outline-row"));
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Case 8");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Part 1", "around the end");
    await page.keyboard.press("Enter");
    assert.equal(await below(page, "Part 1"), LANDS);
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    assert.equal(await lines.evaluate((one) => one === document.activeElement), true);

    // A heading written now is in it.
    await page.locator(HEADING).first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" anew");
    await page.mouse.move(at.x + 9, middle);
    await list.waitFor();
    assert.equal(await rows.first().textContent(), "Part 1 anew");
    await page.mouse.move(words.x + 200, middle);
    await list.waitFor({ state: "detached" });

    // The words as wide as the page: the lines meet neither them nor the bar that sets their width.
    const bar = page.locator(".nt-width");
    await bar.focus();
    await page.keyboard.press("End");
    const [linesAt, barAt, wordsAt] = await Promise.all([lines.boundingBox(), bar.boundingBox(), page.locator(".nt-text").boundingBox()]);
    assert.ok(wordsAt.width > 800, `the words are wide (${wordsAt.width})`);
    assert.equal(meets(linesAt, barAt) || meets(linesAt, wordsAt), false, JSON.stringify({ linesAt, barAt, wordsAt }));

    // Beside the page's history there is none; and a short note never has one.
    await page.getByRole("button", { name: NAMES[locale].more }).last().click();
    assert.equal(await page.getByRole("menuitem", { name: NAMES[locale].outline }).isVisible(), false, "a wide page's menu does without it");
    await page.getByRole("menuitem", { name: NAMES[locale].history }).click();
    await page.locator(".nt-history").waitFor();
    assert.equal(await page.locator(".nt-outline").count(), 0);
    const short = await open("Short", { viewport: { width: 1360, height: 820 } });
    await short.waitForTimeout(200);
    assert.equal(await short.locator(".nt-outline").count(), 0);
    // A link to a heading lights it as well (NoteEditor.tsx `flashAt`).
    await short.locator(".nt-doc p", { hasText: "See" }).getByText("Three").click();
    assert.deepEqual(await lit(short), ["Three"]);
  });

  test(`Notes (${locale}): on a phone the headings are in the note's ··· menu`, async (t) => {
    const { open, shot } = await notes(t, locale);
    const width = locale === "en" ? 320 : 390;
    const page = await open("Tides", { viewport: { width, height: 760 }, isMobile: true, hasTouch: true });
    assert.equal(await page.getByRole("button", { name: NAMES[locale].outline }).isVisible().catch(() => false), false, "no lines at the edge");
    const more = page.locator(".page-head .nt-menu-wrap > .nt-ib");
    await more.tap();
    const first = page.locator(".nt-menu > button").first();
    assert.equal(await first.textContent(), NAMES[locale].outline);
    await shot(page, "phone-menu");
    await first.tap();
    const list = page.locator(".nt-outline-menu"), rows = list.locator(".nt-outline-row");
    await list.waitFor();
    await shot(page, "phone-list");
    const box = await list.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, "on the screen");
    assert.ok(box.y + box.height < 760 - 100, `above the dock (${box.y + box.height})`);
    assert.equal(await rows.count(), 24);
    assert.ok((await rows.first().boundingBox()).height >= 44, "a row a finger hits");
    await rows.filter({ hasText: LONG_NAME }).tap();
    await list.waitFor({ state: "detached" });
    assert.equal(await below(page, LONG_NAME), LANDS);
    await shot(page, "phone-went");

    // Opened again it stands at the heading being read; a press beside it shuts it. A short note's menu has no such row.
    await more.tap();
    await first.tap();
    assert.equal(await list.locator("[aria-current]").textContent(), LONG_NAME);
    await page.touchscreen.tap(8, 700);
    await list.waitFor({ state: "detached" });
    const short = await open("Short", { viewport: { width, height: 760 }, isMobile: true, hasTouch: true });
    await short.locator(".page-head .nt-menu-wrap > .nt-ib").tap();
    await short.locator(".nt-menu").waitFor();
    assert.equal(await short.locator(".nt-menu-outline").count(), 0);
  });
}
