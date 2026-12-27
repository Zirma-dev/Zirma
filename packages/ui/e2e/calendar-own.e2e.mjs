/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/calendar-own.e2e.mjs
 * The calendar Zirma keeps itself (docs/design/own-calendar.md), on a real node, in Chinese and English.
 * - With nothing connected and nothing in it, the page says how to begin, once; an event is added on the grid, is
 *   there without waiting for anyone, and can be undone. Nothing urges the user to connect anything after that.
 * - One time of a repeating event is changed or deleted alone, or with all later ones; a time that is carried moves
 *   alone. Each is undone whole.
 * - Months far ahead have its events, with and without a Google account, and they can be changed there.
 * - Beside a Google account it is one more calendar: offered for a new event, listed, and hidden like the others.
 * - On a phone and in a narrow window its cards fit, and nothing overlaps.
 * - Today says the calendar is empty until something is in it.
 * - A timetable Zirma proposes is drawn at every time it would have, a week off left out; one of them carried moves the
 *   rest; one yes puts all of it in, and Undo takes all of it out.
 * - A new event is told to repeat in its card, with the week's days pressed, and is drawn at each of its times while it
 *   is typed; the card fits a phone. The whole calendar is exported as a file from Settings, once something is in it.
 * Screenshots go to SHOTS when set. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { calendarModule } from "@zirma/module-calendar";
import { assistantTools, invokeOp } from "@zirma/module-kit";
import { chrome, settled, throwawayWorld, withoutNode } from "./browser.mjs";

const shots = process.env.SHOTS?.replace(/\/$/, "");
const pad = (n) => String(n).padStart(2, "0");
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (offset, from = new Date()) => { const d = new Date(from); d.setHours(12); d.setDate(d.getDate() + offset); return local(d); };
const at = (date, time) => new Date(`${date}T${time}`);
/** This week's Monday, and the first Monday of the month three ahead: far outside what is mirrored. */
const monday = day(-((new Date().getDay() + 6) % 7));
const far = (() => { const d = new Date(); d.setHours(12); d.setDate(1); d.setMonth(d.getMonth() + 3); while (d.getDay() !== 1) d.setDate(d.getDate() + 1); return local(d); })();
/** How many Mondays that month has. */
const mondays = (() => { let n = 0; for (const d = at(far, "12:00"), m = d.getMonth(); d.getMonth() === m; d.setDate(d.getDate() + 7)) n++; return n; })();

const ME = "me@example.com";
const google = (capabilities = ["calRead", "calWrite"]) => ({
  accounts: () => [{ email: ME, capabilities }],
  session: async () => ({
    async get(url) {
      if (url.includes("/calendarList")) return { items: [{ id: ME, summary: ME, primary: true, accessRole: "owner" }] };
      return { items: [{ id: "g1", summary: "Review", status: "confirmed", organizer: { self: true, email: ME }, start: { dateTime: at(day(0), "14:00").toISOString() }, end: { dateTime: at(day(0), "15:00").toISOString() } }] };
    },
    async send() { assert.fail("nothing is sent to Google here"); },
  }),
});

const WORDS = {
  zh: {
    save: "保存", edit: "编辑", remove: "删除", undo: "撤销", undone: "撤销了", once: "只这一次", onwards: "这次和以后",
    weekly: "每周", other: "隔周", weekdays: ["星期一", "星期二", "星期三", "星期四", "星期五"], starts: /^从 .+开始/,
    all: "加上了 2 个日程", days: "每周一、四、五", taken: "那天已经有这一项了", first: "说说你每周的安排", connect: "连接 Google 日历", added: "加上了", changed: "改好了", deleted: "删掉了", kept: "记在 Zirma 里", main: "主日历", which: "放进哪个日历", often: "重复", empty: "日历还是空的",
  },
  en: {
    save: "Save", edit: "Edit", remove: "Delete", undo: "Undo", undone: "Undone", once: "This one only", onwards: "This and later",
    weekly: "Every week", other: "Every other week", weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], starts: /^Starts /,
    all: "Added 2 events", days: "every Mon, Thu and Fri", taken: "on that day already", first: "Say what your week is like", connect: "Connect Google Calendar", added: "Added", changed: "Changed", deleted: "Deleted", kept: "Kept in Zirma", main: "Main calendar", which: "Which calendar", often: "Repeats", empty: "Your calendar is empty",
  },
};

/** A picture of the page, light and dark, when they are asked for. */
async function picture(page, name, locale) {
  if (!shots) return;
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme });
    await settled(page);
    await page.screenshot({ path: `${shots}/calendar-own-${name}-${locale}${colorScheme === "dark" ? "-dark" : ""}.png` });
  }
}

/** The page over a real node. `events`: what is in Zirma's own calendar, [title, day, from, to, repeat]. `calls`: what
 * Zirma proposes to add, the way a run does. */
async function open(t, { locale, name, width = 1180, height = 800, view = "week", services, events = [], calls, at: place = "calendar.week" }) {
  const { serve } = throwawayWorld(t, "calendar-own");
  const { home, base } = await serve({ modules: [calendarModule], ...(services ? { services: () => ({ google: services }) } : {}) });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  if (services) await home.syncModule("calendar");
  for (const [index, [title, date, from, to, repeat]] of events.entries()) {
    // As an accepted proposal does: the page has no way to add one that repeats yet.
    invokeOp(home.world, [calendarModule], { op: "calendar.add", requestId: `seed-${index}`, input: {
      account: "zirma", calendarId: "zirma", calendar: "Zirma", eventId: `seed0000${index}`, title,
      when: { start: at(date, from).toISOString(), end: at(date, to).toISOString() }, ...(repeat ? { repeat } : {}),
    } });
  }
  if (calls) {
    const propose = assistantTools(home.world, [calendarModule]).find((tool) => tool.name === "propose");
    await propose.execute({ title: "Timetable", summary: "", calls: calls.map((params) => ({ tool: "calendar_add", params })) }, new AbortController().signal);
  }
  const browser = await chrome(t);
  const phone = width < 600;
  const page = await browser.newPage({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  page.setDefaultTimeout(8000);
  const seen = [];
  page.on("pageerror", (error) => seen.push(error.message));
  t.after(() => assert.deepEqual(seen, [], "no error on the page"));
  await page.clock.setFixedTime(at(day(0), "09:00"));
  await page.addInitScript((saved) => localStorage.setItem("zirma.calendar.view", saved), view);
  await page.goto(`${base}/#p=${place}`);
  const words = WORDS[locale];
  const button = (label) => page.getByRole("button", { name: label, exact: true });
  const card = page.locator(".ev-edit");
  const drawn = (title) => page.locator(".wk-col .ev:not([data-draft])").filter({ hasText: title });
  return {
    page, words, card, button, drawn,
    month: (title) => page.locator(".mo-cell:not([data-other]) .mo-ev").filter({ hasText: title }),
    told: page.locator(".tell"),
    next: () => page.locator(".cal-nav button").last().click(),
    async count(locator, n, what = String(locator)) {
      for (let tries = 0; tries < 60 && await locator.count() !== n; tries++) await page.waitForTimeout(50);
      assert.equal(await locator.count(), n, what);
    },
    async undo() {
      await page.locator(".tell").getByRole("button", { name: words.undo, exact: true }).click();
      await page.locator(".tell").filter({ hasText: words.undone }).waitFor();
    },
    shoot: (step) => picture(page, `${name}-${step}`, locale),
    /** Nothing of the page or of an open card is past the window, and the card's own parts do not cover each other. */
    async fits() {
      await settled(page);
      assert.deepEqual(await page.evaluate(() => {
        const wrong = [];
        for (const el of document.querySelectorAll(".calendar *, .ev-edit *")) if (el.getBoundingClientRect().right > window.innerWidth + 1) wrong.push(`past the window: ${el.className || el.tagName}`);
        const card = document.querySelector(".ev-edit"), edge = card && card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
        for (const el of card?.querySelectorAll("*") ?? []) if (el.getBoundingClientRect().right > edge + 1 && !el.closest(".ev-card-head")) wrong.push(`past the card: ${el.className || el.tagName} ${el.textContent}`);
        const parts = [...document.querySelectorAll(".ev-edit > *")].map((el) => ({ el, box: el.getBoundingClientRect() })).filter(({ box }) => box.height > 0);
        for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
          if (a.box.right > b.box.left + 1 && b.box.right > a.box.left + 1 && a.box.bottom > b.box.top + 1 && b.box.bottom > a.box.top + 1) wrong.push(`${a.el.className} over ${b.el.className}`);
        }
        for (const el of document.querySelectorAll(".ev-edit button, .cal-note span, .cal-note a")) if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline") wrong.push(`cut: ${el.textContent}`);
        return wrong;
      }), []);
    },
  };
}

const DAILY = ["Standup", monday, "10:00", "10:30", { every: "day" }];

for (const locale of ["zh", "en"]) {
  test(`with nothing connected the first event is added on the page, and undone (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, button, drawn, told, count, undo, shoot, fits } = await open(t, { locale, name: "first" });
    const first = page.locator(".cal-note").filter({ hasText: words.first });
    await first.waitFor();
    await page.locator(".week-grid").waitFor();
    assert.equal(await first.getByRole("link", { name: words.connect }).count(), 1);
    assert.equal(await page.locator(".empty-list").count(), 0, "said once");
    assert.equal(await page.locator(".source-bar").count(), 0);
    await fits();
    await shoot("empty");

    const column = await page.locator(".wk-col[data-today]").boundingBox();
    await page.mouse.click(column.x + 20, column.y + 11 * 48 + 10);
    await card.locator(".ev-title").fill("Dentist");
    assert.equal(await card.getByText(words.kept).count(), 0, "there is nowhere else it could be");
    await shoot("card");
    await button(words.save).click();
    await card.waitFor({ state: "detached" });
    await drawn("Dentist").waitFor();
    assert.equal(await drawn("Dentist").and(page.locator("[data-pending]")).count(), 0, "it waits for nobody");
    await told.filter({ hasText: words.added }).waitFor();
    await count(first, 0, "nothing to begin with any more");
    assert.equal(await page.locator(".calendar").getByRole("link").count(), 0, "nothing urges to connect");
    await page.waitForTimeout(400);
    assert.equal(await drawn("Dentist").count(), 1, "drawn once, once the node has told of it");
    await shoot("added");
    await undo();
    await count(drawn("Dentist"), 0);
    await first.waitFor();
  });

  test(`one time of a repeating event, or it and all later ones (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, button, drawn, told, count, undo, shoot, fits } = await open(t, { locale, name: "repeat", events: [DAILY] });
    const pick = async (title, index) => { await drawn(title).nth(index).click(); };
    await count(drawn("Standup"), 7);

    // One only: it is what the card starts with.
    await pick("Standup", 1);
    await shoot("event");
    await button(words.edit).click();
    assert.equal(await button(words.once).getAttribute("aria-pressed"), "true");
    await card.locator(".ev-title").fill("Planning");
    await fits();
    await shoot("edit");
    await button(words.save).click();
    await count(drawn("Planning"), 1);
    await count(drawn("Standup"), 6);
    await told.filter({ hasText: words.changed }).waitFor();
    await undo();
    await count(drawn("Standup"), 7);

    // From one on.
    await pick("Standup", 2);
    await button(words.edit).click();
    await card.locator(".ev-title").fill("Daily");
    await button(words.onwards).click();
    await button(words.save).click();
    await count(drawn("Daily"), 5);
    await count(drawn("Standup"), 2);
    await undo();
    await count(drawn("Standup"), 7);
    await count(drawn("Daily"), 0);

    // Deleted from one on, and one alone.
    await pick("Standup", 3);
    await button(words.remove).click();
    await page.getByRole("alertdialog").waitFor();
    await fits();
    await shoot("delete");
    await button(words.onwards).click();
    await page.getByRole("alertdialog").getByRole("button", { name: words.remove, exact: true }).click();
    await count(drawn("Standup"), 3);
    await told.filter({ hasText: words.deleted }).waitFor();
    await undo();
    await count(drawn("Standup"), 7);
    await pick("Standup", 0);
    await button(words.remove).click();
    await page.getByRole("alertdialog").getByRole("button", { name: words.remove, exact: true }).click();
    await count(drawn("Standup"), 6);
    await undo();
    await count(drawn("Standup"), 7);

    // Carried two hours down: that time alone.
    const box = await drawn("Standup").nth(4).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 8 + 96, { steps: 6 });
    await page.mouse.up();
    await count(drawn("Standup").filter({ hasText: "12:00" }), 1);
    await count(drawn("Standup").filter({ hasText: "10:00" }), 6);
    await told.filter({ hasText: words.changed }).waitFor();
    await undo();
    await count(drawn("Standup").filter({ hasText: "10:00" }), 7);
  });

  test(`a month far ahead has its events, and they can be changed there (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, button, drawn, month, count, next, undo, shoot } = await open(t, { locale, name: "far", view: "month", events: [["Lecture", monday, "09:00", "10:30", { every: "week" }]] });
    await page.locator(".month-grid").waitFor();
    for (let n = 0; n < 3; n++) await next();
    await count(month("Lecture"), mondays);
    assert.equal(await page.locator(".mo-cell[data-unread]").count(), 0, "every day is known");
    await shoot("month");

    // Added, renamed and deleted in that month.
    await page.locator(`.mo-cell:not([data-other])`).nth(9).click({ position: { x: 60, y: 60 } });
    await card.locator(".ev-title").fill("Exam");
    await button(words.save).click();
    await count(month("Exam"), 1);
    await page.waitForTimeout(400);
    assert.equal(await month("Exam").count(), 1, "still there, once, when the node has told of it");
    await month("Lecture").first().click();
    await button(words.edit).click();
    await card.locator(".ev-title").fill("Guest lecture");
    await button(words.save).click();
    await count(month("Guest lecture"), 1);
    await undo();
    await count(month("Guest lecture"), 0);
    await count(month("Lecture"), mondays);
    await month("Exam").click();
    await button(words.remove).click();
    await page.getByRole("alertdialog").getByRole("button", { name: words.remove, exact: true }).click();
    await count(month("Exam"), 0);
    await undo();
    await count(month("Exam"), 1);

    // A week of that month, by the day's number.
    await page.locator(".mo-cell:not([data-other]) .mo-day").nth(8).click();
    await page.locator(".week-grid").waitFor();
    await count(drawn("Lecture"), 1);
  });

  test(`beside a Google account it is one more calendar (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, drawn, month, count, next, shoot, fits } = await open(t, { locale, name: "both", services: google(), events: [["Lecture", monday, "09:00", "10:30", { every: "week" }]] });
    await drawn("Review").waitFor();
    await drawn("Lecture").waitFor();
    assert.equal(await page.locator(".cal-note").count(), 0);

    // Its row in the list hides it.
    await page.locator(".cal-pick-btn").click();
    const rows = page.locator(".cal-card [role=menuitemcheckbox], .cal-card button");
    assert.deepEqual((await rows.allTextContents()).map((text) => text.trim()), [words.main, "Zirma"]);
    await shoot("list");
    await rows.filter({ hasText: "Zirma" }).click();
    await count(drawn("Lecture"), 0);
    await count(drawn("Review"), 1);
    await rows.filter({ hasText: "Zirma" }).click();
    await count(drawn("Lecture"), 1);
    await page.keyboard.press("Escape");

    // A new event goes to Google unless Zirma's is chosen.
    const column = await page.locator(".wk-col[data-today]").boundingBox();
    await page.mouse.click(column.x + 20, column.y + 11 * 48 + 10);
    await card.locator(".ev-title").fill("Dentist");
    const choice = card.getByRole("combobox", { name: words.which });
    assert.equal((await choice.textContent()).trim(), words.main);
    await choice.click();
    assert.deepEqual((await page.locator(".choice-option").allTextContents()).map((text) => text.trim()), [words.main, "Zirma"]);
    await page.locator(".choice-option").filter({ hasText: "Zirma" }).click();
    await fits();
    await shoot("card");
    await page.getByRole("button", { name: words.save, exact: true }).click();
    await count(drawn("Dentist"), 1);
    assert.equal(await drawn("Dentist").and(page.locator("[data-pending]")).count(), 0);

    // Far ahead only Zirma's own is known, which is said.
    await page.locator(".cal-view button").last().click();
    for (let n = 0; n < 3; n++) await next();
    await count(month("Lecture"), mondays);
    assert.ok(await page.locator(".mo-cell[data-unread]").count() > 27);
    await page.locator(".cal-note.quiet").waitFor();
    await shoot("far");
    await page.locator(".mo-cell:not([data-other]) .mo-day").nth(8).click();
    await count(drawn("Lecture"), 1);
    await page.locator(".cal-note.quiet").waitFor();
    assert.equal(await page.locator(".empty-list").count(), 0);
    await shoot("far-week");
  });

  test(`a Google account that is only read: new events are kept in Zirma, and it says so (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, button, drawn, shoot } = await open(t, { locale, name: "read-only", services: google(["calRead"]) });
    await drawn("Review").waitFor();
    assert.equal(await page.locator(".cal-pick-btn").count(), 0, "one calendar needs no list");
    const column = await page.locator(".wk-col[data-today]").boundingBox();
    await page.mouse.click(column.x + 20, column.y + 11 * 48 + 10);
    await card.locator(".ev-title").fill("Dentist");
    await card.getByText(words.kept).waitFor();
    assert.equal(await card.getByRole("combobox", { name: words.which }).count(), 0);
    await shoot("card");
    await button(words.save).click();
    await drawn("Dentist").waitFor();
  });

  test(`on a phone the first line, the cards and the two choices fit (${locale})`, { timeout: 60_000 }, async (t) => {
    const empty = await open(t, { locale, name: "phone-first", width: 375, height: 812, view: "today" });
    await empty.page.locator(".cal-note").filter({ hasText: empty.words.first }).waitFor();
    await empty.fits();
    assert.equal(await empty.page.locator(".cal-note").count(), 1, "said once");
    await empty.shoot("empty");

    const { page, words, card, button, count, undo, shoot, fits } = await open(t, { locale, name: "phone", width: 375, height: 812, view: "today", events: [DAILY] });
    const event = page.locator(".wk-col .ev").filter({ hasText: "Standup" });
    await event.tap();
    await shoot("event");
    await button(words.edit).tap();
    await card.locator(".ev-title").fill("Planning");
    await button(words.onwards).tap();
    await fits();
    await shoot("edit");
    await button(words.save).tap();
    await count(page.locator(".wk-col .ev").filter({ hasText: "Planning" }), 1);
    await shoot("changed");
    await undo();
    await count(event, 1);
    await event.tap();
    await button(words.remove).tap();
    await page.getByRole("alertdialog").waitFor();
    await fits();
    await shoot("delete");
  });

  test(`a new event is told to repeat in its card, and the calendar is taken along as a file (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, button, drawn, told, count, undo, shoot, fits, next } = await open(t, { locale, name: "often" });
    const settings = async () => { await page.goto(`${page.url().split("#")[0]}#p=core.settings`); await page.locator("#set-tab-accounts").click(); };
    await settings();
    await page.locator(".set-hero").waitFor();
    assert.equal(await page.locator('a[href="/api/calendar/export"]').count(), 0, "nothing to take along yet");
    await page.goto(`${page.url().split("#")[0]}#p=calendar.week`);
    await page.locator(".week-grid").waitFor();
    await next();
    // The Tuesday of next week, at ten.
    const tuesday = day(8, at(monday, "12:00")), column = await page.locator(".wk-col").nth(1).boundingBox();
    await page.mouse.click(column.x + 20, column.y + 10 * 48 + 10);
    await card.locator(".ev-title").fill("Algebra");
    const typed = page.locator(".wk-col .ev[data-draft]"), press = (name) => card.locator(".ev-days").getByRole("button", { name, exact: true }).click();
    const choose = async (label) => { await card.getByRole("combobox", { name: words.often }).click(); await page.getByRole("option", { name: label, exact: true }).click(); };
    await count(typed, 1);
    await choose(words.weekly);
    await count(typed, 1, "on the day it was put on");
    assert.equal(await card.locator(".ev-days [aria-pressed=true]").count(), 1);
    // Monday, Wednesday and Friday, and no longer the Tuesday: it begins on the Wednesday.
    for (const name of [words.weekdays[0], words.weekdays[2], words.weekdays[4], words.weekdays[1]]) await press(name);
    await count(typed, 2);
    await card.getByText(words.starts).waitFor();
    await card.locator(".ev-until input").fill(day(14 + 2, at(monday, "12:00")));
    await shoot("card");
    await fits();
    await button(words.save).click();
    await card.waitFor({ state: "detached" });
    await count(drawn("Algebra"), 2);
    await next();
    await count(drawn("Algebra"), 2, "to the Wednesday of the week after, that day included");
    await next();
    await count(drawn("Algebra"), 0);
    assert.ok((await told.innerText()).includes("Algebra"));

    await settings();
    const link = page.locator('a[href="/api/calendar/export"]');
    await link.waitFor();
    await link.scrollIntoViewIfNeeded();
    await shoot("settings");
    const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
    assert.equal(file.suggestedFilename(), "Zirma.ics");
    const text = readFileSync(await file.path(), "utf8");
    assert.match(text, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=/);
    assert.match(text, new RegExp(`DTSTART[^:]*:${day(1, at(tuesday, "12:00")).replaceAll("-", "")}T\\d{6}\\r\\n`));
    await undo();
    await link.waitFor({ state: "detached" });
  });

  test(`on a phone and in a narrow window the card of one that repeats fits (${locale})`, { timeout: 60_000 }, async (t) => {
    for (const width of [320, 375, 700]) {
      const { page, card, button, words, shoot, fits } = await open(t, { locale, name: `often-${width}`, width, height: 812, view: "today" });
      await page.locator(".cal-tools button, .cal-add").last().click();
      await card.getByRole("combobox", { name: words.often }).click();
      await page.getByRole("option", { name: words.other, exact: true }).click();
      await card.locator(".ev-days").waitFor();
      await fits();
      if (width < 600) for (const box of await card.locator(".ev-days button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height))) assert.ok(box >= (width < 360 ? 34 : 38), `${box}px is too small for a finger`);
      // The days stand further from what is beside them than from each other.
      if (width > 600) {
        const [last, until] = await Promise.all([card.locator(".ev-days").boundingBox(), card.locator(".ev-until").boundingBox()]);
        assert.ok(until.x - (last.x + last.width) >= 12, `${until.x - last.x - last.width}px between the days and the last day`);
      }
      await shoot("card");
      await card.locator(".ev-title").fill("Clinic");
      await button(words.save).click();
      await card.waitFor({ state: "detached" });
    }
  });

  test(`Today says the calendar is empty, and not that none is connected (${locale})`, { timeout: 60_000 }, async (t) => {
    const words = WORDS[locale], today = day(0);
    const own = { account: "zirma", provider: "zirma", used: false, name: "Zirma", syncedAt: null, error: null, reconnect: false, canWrite: true, calendars: [{ id: "zirma", name: "Zirma", writable: true, varied: true, k: "blue" }] };
    const state = {
      protocol: 1, cursor: 0, runs: [], receipts: {}, projects: [], proposals: [], notices: [], areas: [], conversations: [], automations: [],
      settings: { locale, model: null, thinking: null, firstRunAt: new Date().toISOString() },
      views: { calendar: [{ id: "week", title: "Calendar" }] },
      modules: { calendar: { today, from: day(-20), to: day(40), events: [], pending: [], sources: [own] } },
    };
    const browser = await chrome(t);
    for (const [width, height] of [[1180, 800], [375, 812]]) {
      own.used = false;
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(at(today, "09:00"));
      await withoutNode(page, () => state);
      await page.goto("https://zirma.test/");
      await page.locator(".today-next").filter({ hasText: words.empty }).waitFor();
      await picture(page, `today-${width}`, locale);
      // Something is in it, on another day: today is free, as with any calendar.
      own.used = true;
      await page.reload();
      await page.locator(".today-next").waitFor();
      assert.equal(await page.locator(".today-next").filter({ hasText: words.empty }).count(), 0);
      own.used = false;
      await page.reload();
      await page.locator(".today-way button").click();
      await page.locator(".cal-note").filter({ hasText: words.first }).waitFor();
      await page.close();
    }
  });
}

for (const [locale, width] of [["zh", 560], ["en", 700]]) {
  test(`a narrow window: the list of days takes a new event (${locale}, ${width}px)`, async (t) => {
    const { page, words, card, button, told, shoot, fits } = await open(t, { locale, name: `narrow-${width}`, width: Math.max(width, 601), height: 760, events: [DAILY] });
    await page.setViewportSize({ width, height: 760 });
    const event = page.locator(".calendar button:visible").filter({ hasText: "Standup" }).first();
    await event.waitFor();
    await fits();
    await shoot("list");
    await event.click();
    await button(words.edit).click();
    await card.locator(".ev-title").fill("Planning");
    await fits();
    await shoot("edit");
    await button(words.save).click();
    await told.filter({ hasText: words.changed }).waitFor();
  });
}

/** A class on three days from this Monday, off all of next week, and one more class. */
const TIMETABLE = [
  { title: "Algebra", start: `${monday}T10:00`, end: `${monday}T11:30`, location: "Room 3", repeat: "week", on: ["MO", "WE", "FR"], until: day(45, at(monday, "12:00")), skip: [`${day(7, at(monday, "12:00"))}/${day(13, at(monday, "12:00"))}`] },
  { title: "Chemistry", start: `${day(1, at(monday, "12:00"))}T14:00`, end: `${day(1, at(monday, "12:00"))}T15:00`, repeat: "week" },
];
for (const locale of ["zh", "en"]) {
  test(`a proposed timetable is drawn whole, moved by any of its times, put in with one yes and taken out with one press (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, card, told, next, count, undo, shoot, fits } = await open(t, { locale, name: "proposed", calls: TIMETABLE });
    const dashed = (title) => page.locator(".wk-col .ev[data-proposed]").filter({ hasText: title });
    /** On which columns it is, Monday first. */
    const columns = (title) => page.locator(".wk-col").evaluateAll((all, name) => all.flatMap((column, n) => ([...column.querySelectorAll(".ev:not(.ev-carry)")].some((el) => el.textContent.includes(name)) ? [n] : [])), title);
    const on = async (title, days) => {
      for (let tries = 0; tries < 60 && String(await columns(title)) !== String(days); tries++) await page.waitForTimeout(50);
      assert.deepEqual(await columns(title), days);
    };
    await on("Algebra", [0, 2, 4]);
    await on("Chemistry", [1]);
    await shoot("week");
    await next();
    await on("Chemistry", [1]);
    await on("Algebra", []);
    await next();
    await on("Algebra", [0, 2, 4]);

    /** Carries Wednesday's or whichever is `from` so many days and hours on. */
    const carry = async (from, days, hours) => {
      const box = await dashed("Algebra").nth(from).boundingBox(), width = (await page.locator(".wk-col").first().boundingBox()).width;
      const x = box.x + box.width / 2, y = box.y + 8;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + days * width, y + hours * 48, { steps: 8 });
      await page.mouse.up();
    };
    await carry(1, 0, 2);
    await count(dashed("Algebra").filter({ hasText: "12:00" }), 3, "the hour is for all of them");
    await carry(1, 1, 0);
    await on("Algebra", [0, 3, 4]);
    // Where it is already: said, and nothing moves.
    await carry(1, 1, 0);
    await page.locator(".cal-note[role=alert]").filter({ hasText: words.taken }).waitFor();
    await on("Algebra", [0, 3, 4]);
    await page.locator(".cal-nav button").first().click();
    await page.locator(".cal-nav button").first().click();
    await on("Algebra", [0, 3, 4]);
    await count(dashed("Algebra").filter({ hasText: "12:00" }), 3);

    await dashed("Algebra").first().click();
    await card.getByText(words.days).waitFor();
    await fits();
    await shoot("proposed-card");
    await card.locator(".ev-foot button").last().click();
    await told.filter({ hasText: words.all }).waitFor();
    await count(page.locator(".wk-col .ev[data-proposed]"), 0);
    await on("Algebra", [0, 3, 4]);
    await on("Chemistry", [1]);
    await shoot("put-in");
    await undo();
    await on("Algebra", []);
    await on("Chemistry", []);
  });

  test(`a yes on Today to a timetable can be undone there; on a phone it fits (${locale})`, { timeout: 60_000 }, async (t) => {
    const { page, words, told, undo, shoot } = await open(t, { locale, name: "yes", width: 390, height: 820, calls: TIMETABLE, at: "core.today" });
    const id = await page.evaluate(async () => (await (await fetch("/api/state")).json()).proposals[0].id);
    await page.evaluate((item) => { location.hash = `#p=core.today&item=p:${item}`; }, id);
    const reading = page.getByRole("dialog");
    await reading.getByText("Algebra").first().waitFor();
    await settled(page);
    assert.ok(await reading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await shoot("reading");
    await reading.locator(".inbox-actions button").first().click();
    await told.filter({ hasText: words.all }).waitFor();
    await shoot("told");
    await undo();
  });
}
