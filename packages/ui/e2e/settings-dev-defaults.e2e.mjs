/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/settings-dev-defaults.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Settings → Models has a model and a
 * thinking level of their own for development sessions, under the two every conversation uses. Each starts as "the
 * same as the default", a choice is kept in the user's settings without touching the common default, and the first
 * option clears it. The Code page then names the session default in its model picker. In Chinese and English, wide
 * and at a phone's width, nothing overlapping and nothing past the edge. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { getSettings, updateSettings } from "@zirma/core";
import { translate } from "@zirma/words/dict";
import { chrome, throwawayWorld, withoutNode } from "./browser.mjs";

const FLASH = { id: "flash", provider: "deepseek", name: "DeepSeek Flash", reasoning: true, engineDefault: true };
const GPT = { id: "gpt-5.4", provider: "openai", name: "GPT-5.4", reasoning: true };

/** Waits until the node's settings say `value` under `key`, as a choice made in the page is saved a moment later. */
async function saved(world, key, value) {
  for (let i = 0; i < 150 && getSettings(world)[key] !== value; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(getSettings(world)[key], value);
}

for (const locale of ["en", "zh"]) {
  test(`Settings (${locale}): development sessions get a default model and thinking level of their own`, async (t) => {
    const say = (key) => translate(locale, key);
    const browser = await chrome(t);
    const { serve } = throwawayWorld(t, "settings-dev-defaults");
    const { home, base } = await serve({ modules: [] });

    for (const width of [1180, 390]) {
      updateSettings(home.world, { locale, firstRunAt: new Date().toISOString(), model: "deepseek/flash", thinking: "high", devModel: null, devThinking: null });
      const phone = width < 600;
      const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, locale: locale === "en" ? "en-US" : "zh-CN" });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `settings-dev-defaults-${locale}-${width}-${name}.png`) }); };
      await page.route("**/api/models", (route) => route.fulfill({ json: { models: [FLASH, GPT] } }));
      await page.route("**/api/connections/models", (route) => route.fulfill({ json: { providers: [], piKeys: [], piSubscriptions: [] } }));
      await page.route("**/api/connections/models/usage*", (route) => route.fulfill({ json: { usage: [] } }));

      await page.goto(`${base}/#p=core.settings`);
      await page.locator("#set-tab-models").click();
      const row = (key) => page.locator("#set-pane-models .set-row").filter({ has: page.locator(".set-name", { hasText: new RegExp(`^${say(key)}$`) }) });
      const model = row("models.dev").locator(".model-select"), level = row("models.devThinking").locator(".model-select");
      await model.waitFor();
      assert.match(await model.textContent(), new RegExp(say("models.dev.same")), "a session's model starts as the default");
      assert.match(await level.textContent(), new RegExp(say("models.dev.same")), "and so does its thinking level");
      await shot("start");

      await model.click();
      await shot("open");
      await page.getByRole("option", { name: /^GPT-5\.4/ }).click();
      await saved(home.world, "devModel", "openai/gpt-5.4");
      await level.click();
      await page.getByRole("option", { name: say("models.thinking.low"), exact: true }).click();
      await saved(home.world, "devThinking", "low");
      assert.deepEqual([getSettings(home.world).model, getSettings(home.world).thinking], ["deepseek/flash", "high"], "the common defaults are other settings");
      await page.waitForFunction(([name, low]) => {
        const chosen = [...document.querySelectorAll("#set-pane-models .set-row .model-select")].map((el) => el.textContent ?? "");
        return chosen.length === 4 && chosen[2].includes(name) && chosen[3].includes(low);
      }, ["GPT-5.4", say("models.thinking.low")]);
      await shot("chosen");

      const laidOut = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll("#set-pane-models .set-row > *")].map((el) => el.getBoundingClientRect()).filter((box) => box.width && box.height);
        let hits = 0;
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hits++;
        }
        return { hits, outside: boxes.filter((box) => box.left < -1 || box.right > innerWidth + 1).length, scroll: document.documentElement.scrollWidth > innerWidth + 1 };
      });
      assert.deepEqual(laidOut, { hits: 0, outside: 0, scroll: false });

      // Back to the first option: a session uses the common default again.
      await model.click();
      await page.getByRole("option", { name: say("models.dev.same"), exact: true }).click();
      await saved(home.world, "devModel", null);
      await level.click();
      await page.getByRole("option", { name: say("models.dev.same"), exact: true }).click();
      await saved(home.world, "devThinking", null);
      await context.close();
    }
  });
}

test("Settings: with no model to choose yet, the page says to sign in once and leaves the session rows out", async (t) => {
  const browser = await chrome(t);
  const { serve } = throwawayWorld(t, "settings-dev-defaults-none");
  const { home, base } = await serve({ modules: [] });
  updateSettings(home.world, { locale: "en", firstRunAt: new Date().toISOString() });
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(6000);
  await page.route("**/api/models", (route) => route.fulfill({ json: { models: [] } }));
  await page.route("**/api/connections/models", (route) => route.fulfill({ json: { providers: [], piKeys: [], piSubscriptions: [] } }));
  await page.route("**/api/connections/models/usage*", (route) => route.fulfill({ json: { usage: [] } }));
  await page.goto(`${base}/#p=core.settings`);
  await page.locator("#set-tab-models").click();
  await page.locator("#set-pane-models").getByText(translate("en", "models.default.none")).waitFor();
  assert.equal(await page.locator("#set-pane-models .set-name", { hasText: translate("en", "models.dev") }).count(), 0);
  assert.equal(await page.locator("#set-pane-models .set-name", { hasText: translate("en", "models.devThinking") }).count(), 0);
  await page.close();
});

test("Code: a new session's model picker names the default the user gave development sessions", async (t) => {
  const browser = await chrome(t);
  const date = "2026-01-01T10:00:00Z";
  const project = { id: "project-1", name: "Test project", path: "/sample", trustedAt: date, createdAt: date };
  const state = (settings) => ({ protocol: 1, cursor: 0, modules: {}, views: {}, areas: [], receipts: {}, conversations: [], projects: [project],
    settings: { locale: "en", firstRunAt: date, ...settings }, devAccess: "allowed", proposals: [], automations: [], runs: [], notices: [] });
  for (const [settings, expected] of [
    [{ model: "deepseek/flash", devModel: "openai/gpt-5.4" }, "GPT-5.4"],
    [{ model: "deepseek/flash", devModel: null }, "DeepSeek Flash"],
  ]) {
    const page = await browser.newPage({ locale: "en-US", serviceWorkers: "block" });
    page.setDefaultTimeout(6000);
    await withoutNode(page, state(settings));
    await page.route("**/api/models", (route) => route.fulfill({ json: { models: [FLASH, GPT] } }));
    await page.route("**/api/skills", (route) => route.fulfill({ json: { skills: [], found: [], problems: [] } }));
    await page.goto("https://alfred.test/#p=core.dev");
    const picker = page.locator(".dev-stage .model-picker");
    await picker.waitFor();
    await page.waitForFunction((name) => document.querySelector(".dev-stage .model-picker")?.textContent?.includes(name), expected);
    await page.close();
  }
});
