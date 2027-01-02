/** The sheet for today on the notes' first page (docs/design/notes-jots.md §2) on a real node with a throwaway folder. A
 * press on it opens the day with the cursor in it before the press is over, which is what brings up an iPhone's
 * keyboard, whatever the answers of the home node take; back from the day, the sheet says what was written. The first
 * jot of all is written from there, words from another device come in above the line being written, and Settings take
 * the sheet away or keep the days under another page. In Chinese and English, wide and at two phones' widths, light and
 * dark. The contents and the page of a day: notes-jots.e2e.mjs.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build (SHOTS=<dir> keeps pictures). */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { settled } from "./browser.mjs";
import { DAYS, LONG, atItem, clashes, clean, itemOf, node, pressed, until } from "./jotsWorld.mjs";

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
    const { open, text, at } = await node(t, "jots-slow", "en", { days: some ? { ...DAYS, "2026-12-30": "Split the mint.\n\nWatered it." } : DAYS });
    const page = await open(null, { width: 390 });
    await page.locator(".nt-today").waitFor();
    if (some) await page.locator(".nt-today-words").getByText("Watered it.").waitFor();
    await page.waitForTimeout(300);
    await page.route("**/api/**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 3000)); await route.fallback().catch(() => {}); });
    const { title, line, empty } = await pressed(page, ".nt-today-open");
    assert.deepEqual({ title, line, empty }, { title: "December 30", line: some ? 2 : 0, empty: true });
    await page.keyboard.type("Three pots.", { delay: 60 });
    // The day's own answer has come, and the save's: the cursor is where it was.
    await page.waitForTimeout(3600);
    await page.keyboard.type(" Or four.");
    await until(() => existsSync(at("Jots/2026-12-30")) && text("Jots/2026-12-30").includes("four"), 12_000);
    assert.equal(text("Jots/2026-12-30"), `${some ? "Split the mint.\n\nWatered it.\n\n" : ""}Three pots. Or four.\n`);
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
    const { open, text } = await node(t, "jots-end", "en", { days: { ...DAYS, "2026-12-30": `Split the mint.\n\nWatered it.\n\n${end}` } });
    const page = await open(null, { width: 390 });
    await page.locator(".nt-today-words").getByText("Watered it.").waitFor();
    assert.equal((await pressed(page, ".nt-today-open")).empty, true, end);
    await page.keyboard.type("Rain.");
    await until(() => /Rain/.test(text("Jots/2026-12-30")));
    assert.equal(text("Jots/2026-12-30"), `Split the mint.\n\nWatered it.\n\n${end}\n\nRain.\n`);
  }
});

test("Jots: words from another device come in above the empty line a day was opened with", async (t) => {
  const { open, text } = await node(t, "jots-line", "en", { days: { ...DAYS, "2026-12-30": "Split the mint.\n\nWatered it." } });
  const phone = await open(null, { width: 390 }), mac = await open("Jots/2026-12-30");
  await phone.locator(".nt-today-words").getByText("Watered it.").waitFor();
  assert.equal((await pressed(phone, ".nt-today-open")).line, 2);
  await mac.locator(".nt-doc").getByText("Watered it.").click();
  await mac.keyboard.press("End");
  await mac.keyboard.press("Enter");
  await mac.keyboard.type("From the Mac.");
  await phone.locator(".nt-doc").getByText("From the Mac.").waitFor();
  await phone.keyboard.type("From the phone.");
  await until(() => /phone/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "Split the mint.\n\nWatered it.\n\nFrom the Mac.\n\nFrom the phone.\n");
  // And again, the phone on a new line of its own under what it wrote.
  await phone.keyboard.press("Enter");
  await mac.locator(".nt-doc").getByText("From the phone.").waitFor();
  await mac.locator(".nt-doc").getByText("Split the mint.").click();
  await mac.keyboard.press("End");
  await mac.keyboard.type(" Three pots.");
  await phone.locator(".nt-doc").getByText("Three pots.").waitFor();
  await phone.keyboard.type("Last.");
  await until(() => /Last/.test(text("Jots/2026-12-30")));
  assert.equal(text("Jots/2026-12-30"), "Split the mint. Three pots.\n\nWatered it.\n\nFrom the Mac.\n\nFrom the phone.\n\nLast.\n");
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
  const { open } = await node(t, "jots-still", "en", { days: { ...DAYS, "2026-12-30": "Split the mint.\n\nWatered it." } });
  const page = await open(null, { width: 390 }), moving = () => page.evaluate(() => [...document.querySelectorAll(".nt-scroll")].flatMap((one) => one.getAnimations()).length);
  const sheet = page.locator(".nt-today");
  await sheet.getByText("Watered it.").waitFor();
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
