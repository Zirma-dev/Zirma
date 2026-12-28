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
 * Screenshots go to SHOTS when set. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { calendarModule } from "@zirma/module-calendar";
import { invokeOp } from "@zirma/module-kit";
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
    first: "说说你每周的安排", connect: "连接 Google 日历", added: "加上了", changed: "改好了", deleted: "删掉了", kept: "记在 Zirma 里", main: "主日历", empty: "日历还是空的",
  },
  en: {
    save: "Save", edit: "Edit", remove: "Delete", undo: "Undo", undone: "Undone", once: "This one only", onwards: "This and later",
    first: "Say what your week is like", connect: "Connect Google Calendar", added: "Added", changed: "Changed", deleted: "Deleted", kept: "Kept in Zirma", main: "Main calendar", empty: "Your calendar is empty",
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

/** The page over a real node. `events`: what is in Zirma's own calendar, [title, day, from, to, repeat]. */
async function open(t, { locale, name, width = 1180, height = 800, view = "week", services, events = [] }) {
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
  const browser = await chrome(t);
  const phone = width < 600;
  const page = await browser.newPage({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  page.setDefaultTimeout(8000);
  const seen = [];
  page.on("pageerror", (error) => seen.push(error.message));
  t.after(() => assert.deepEqual(seen, [], "no error on the page"));
  await page.clock.setFixedTime(at(day(0), "09:00"));
  await page.addInitScript((saved) => localStorage.setItem("zirma.calendar.view", saved), view);
  await page.goto(`${base}/#p=calendar.week`);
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
    const choice = card.locator(".field-select");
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
    assert.equal(await card.locator(".field-select").count(), 0);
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
