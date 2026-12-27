/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/calendar-save.e2e.mjs
 * Saving on the calendar page, on a real node with a stand-in Google that answers only when told to.
 * - A new event and a rename are drawn, marked as on their way, before the node has told the page of them.
 * - When the node's word comes first and the answer to the save after it, the event is still drawn once: both name
 *   the same event.
 * - When Google answers they are events like any other.
 * Screenshots go to SHOTS when set. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { calendarModule } from "@zirma/module-calendar";
import { chrome, throwawayWorld } from "./browser.mjs";

const shots = process.env.SHOTS?.replace(/\/$/, "");
const ME = "me@example.com";
const at = (hour) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).toISOString(); };

/** A Google with one calendar that keeps what it is sent; each change waits until `answer` is called. */
function slowGoogle() {
  const events = [{ id: "focus", summary: "Focus", status: "confirmed", etag: "\"e1\"", organizer: { self: true, email: ME }, start: { dateTime: at(10) }, end: { dateTime: at(11) } }];
  const waiting = [];
  return {
    /** Answers the change being sent, once there is one. */
    async answer() {
      for (let tries = 0; !waiting.length && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.ok(waiting.length, "a change reached Google");
      waiting.shift()();
    },
    google: {
      accounts: () => [{ email: ME, capabilities: ["calRead", "calWrite"] }],
      session: async () => ({
        async get(url) {
          if (url.includes("/calendarList")) return { items: [{ id: ME, summary: "Me", primary: true, accessRole: "owner" }] };
          return events.find((event) => url.includes(`/events/${event.id}`)) ?? { items: events };
        },
        async send(method, url, body) {
          await new Promise((resolve) => waiting.push(resolve));
          if (method === "POST") events.push({ status: "confirmed", etag: "\"n1\"", organizer: { self: true, email: ME }, ...body });
          else Object.assign(events.find((event) => url.includes(`/events/${event.id}`)), body);
          return { status: 200, body: method === "POST" ? events.at(-1) : events.find((event) => url.includes(`/events/${event.id}`)) };
        },
      }),
    },
  };
}

/** Holds back the answers to the requests a page makes to `path` from `hold()` until `release()`. */
async function gate(page, path) {
  let held = null, open = () => {};
  await page.route(path, async (route) => {
    const response = await route.fetch().catch(() => null);
    await held;
    // The page or the node may be gone by then: the test has ended.
    await (response ? route.fulfill({ response }) : route.abort()).catch(() => {});
  });
  return { hold() { held = new Promise((resolve) => { open = resolve; }); }, release() { held = null; open(); } };
}

for (const locale of ["zh", "en"]) {
  test(`a saved event is drawn at once, and once (${locale})`, { timeout: 60_000 }, async (t) => {
    const { serve } = throwawayWorld(t, "calendar-save");
    const { google, answer } = slowGoogle();
    const { home, base } = await serve({ modules: [calendarModule], services: () => ({ google }) });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    await home.syncModule("calendar");
    const browser = await chrome(t);
    const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(at(9)));
    await page.addInitScript(() => localStorage.setItem("zirma.calendar.view", "week"));
    await page.goto(`${base}/#p=calendar.week`);
    const zh = locale === "zh";
    const drawn = (title) => page.locator(".wk-col .ev:not([data-draft])").filter({ hasText: title });
    const shoot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/calendar-save-${name}-${locale}.png` }); };
    const pending = (title) => drawn(title).and(page.locator("[data-pending]"));
    const arrived = async (title) => {
      await drawn(title).and(page.locator(":not([data-pending])")).waitFor();
      assert.equal(await drawn(title).count(), 1);
    };
    /** After whatever is still on its way to the page has come. */
    const once = async (title) => { await page.waitForTimeout(400); assert.equal(await drawn(title).count(), 1, `${title} is drawn once`); };
    const form = page.locator(".ev-edit");
    const save = () => form.getByRole("button", { name: zh ? "保存" : "Save", exact: true }).click();

    const focus = await drawn("Focus").boundingBox();
    const add = async (title, hoursLater) => {
      await page.mouse.click(focus.x + 20, focus.y + hoursLater * 48 + 10);
      await form.locator(".ev-title").fill(title);
      await save();
    };
    const state = await gate(page, "**/api/state*"), create = await gate(page, "**/api/ops/calendar.create");

    // The node says nothing yet: the page draws the new event itself.
    state.hold();
    await add("Lunch", 2);
    await form.waitFor({ state: "detached" });
    await pending("Lunch").waitFor();
    await shoot("new");
    state.release();
    await once("Lunch");
    await answer();
    await arrived("Lunch");

    // The node's word first, the answer to the save after it.
    create.hold();
    await add("Walk", 4);
    await pending("Walk").waitFor();
    create.release();
    await form.waitFor({ state: "detached" });
    await once("Walk");
    await answer();
    await arrived("Walk");

    // The one there was, renamed.
    await drawn("Focus").click();
    await page.getByRole("button", { name: zh ? "编辑" : "Edit", exact: true }).click();
    await form.locator(".ev-title").fill("Writing");
    state.hold();
    await save();
    await form.waitFor({ state: "detached" });
    await pending("Writing").waitFor();
    assert.equal(await drawn("Focus").count(), 0, "the old name is gone at once");
    await shoot("renamed");
    state.release();
    await once("Writing");
    await answer();
    await arrived("Writing");
  });
}
