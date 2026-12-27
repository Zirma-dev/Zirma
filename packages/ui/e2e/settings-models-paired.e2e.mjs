/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/settings-models-paired.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). On a paired device Settings → Models
 * has the default model and thinking level to choose, above the subscription usage, and no sign-ins or keys: those
 * stay on the home node's Mac (docs/design/settings-and-connections.md §3.4). In Chinese and English, wide and at a
 * phone's width, nothing overlapping. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { getSettings, updateSettings } from "@zirma/core";
import { translate } from "@zirma/words/dict";
import { chrome, throwawayWorld } from "./browser.mjs";

const FLASH = { id: "flash", provider: "deepseek", name: "DeepSeek Flash", reasoning: true, engineDefault: true };
const GPT = { id: "gpt-5.4", provider: "openai", name: "GPT-5.4", reasoning: true };

for (const locale of ["en", "zh"]) {
  test(`Settings (${locale}): a paired device chooses the default model and thinking level`, async (t) => {
    const say = (key) => translate(locale, key);
    const browser = await chrome(t);
    const { serve } = throwawayWorld(t, "settings-models-paired");
    const { home, base } = await serve({ modules: [] });

    for (const width of [1180, 390]) {
      updateSettings(home.world, { locale, firstRunAt: new Date().toISOString(), model: null, thinking: null });
      const phone = width < 600;
      const context = await browser.newContext({ viewport: { width, height: 820 }, isMobile: phone, hasTouch: phone, locale: locale === "en" ? "en-US" : "zh-CN" });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `settings-models-paired-${locale}-${width}-${name}.png`) }); };
      await page.route("**/api/remote", (route) => route.fulfill({ json: { local: false, device: { id: "other-1", name: "Laptop", kind: phone ? "phone" : "browser", scopes: [], createdAt: new Date().toISOString() } } }));
      // The models are slow to come the first time: until then the row says so, not that nobody is signed in.
      const listed = Promise.withResolvers();
      let models = [];
      await page.route("**/api/models", async (route) => { await listed.promise; return route.fulfill({ json: { models } }); });
      await page.route("**/api/connections/models/usage*", (route) => route.fulfill({ json: { usage: [{
        provider: "openai-codex", plan: "pro", status: "ready", checkedAt: Date.now(),
        windows: [{ id: "primary", minutes: 300, used: 42, resetsAt: Date.now() + 3 * 3_600_000 }],
      }] } }));
      const asked = [];
      page.on("request", (request) => { const { pathname } = new URL(request.url()); if (pathname.startsWith("/api/connections/") && !pathname.endsWith("/usage")) asked.push(pathname); });

      await page.goto(`${base}/#p=core.settings`);
      await page.locator("#set-tab-models").click();
      const pane = page.locator("#set-pane-models");
      const row = (key) => pane.locator(".set-row", { hasText: say(key) }).first();
      await row("models.default").getByText(say("auto.loading")).waitFor();
      assert.equal(await pane.getByText(say("models.default.none.onMac")).count(), 0);
      listed.resolve();
      await pane.getByText(say("models.default.none.onMac")).waitFor();
      models = [FLASH, GPT];
      await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });

      // The model: shown at once, kept by the home node.
      const model = pane.getByRole("combobox", { name: new RegExp(`^${say("models.default")}:`) });
      await model.click();
      await shot("open");
      await page.getByRole("option", { name: /^GPT-5\.4/ }).click();
      await page.waitForFunction(() => document.querySelector("#set-pane-models .model-select")?.textContent?.includes("GPT-5.4"));
      const kept = async (field, value) => {
        for (const end = Date.now() + 5000; getSettings(home.world)[field] !== value;) {
          assert.ok(Date.now() < end, `${field} is ${getSettings(home.world)[field]}, not ${value}`);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      };
      await kept("model", "openai/gpt-5.4");
      // The thinking level.
      const thinking = pane.getByRole("combobox", { name: new RegExp(`^${say("models.thinking")}:`) });
      await thinking.click();
      await page.getByRole("option", { name: say("models.thinking.high"), exact: true }).click();
      await kept("thinking", "high");
      await pane.getByText("42%", { exact: true }).waitFor();
      await shot("chosen");

      // Nothing overlaps, and nothing goes past the page's side.
      const overlap = await pane.evaluate((root) => {
        let hits = 0;
        for (const line of root.querySelectorAll(".set-row, .usage-row, .usage-heading")) {
          const boxes = [...line.children].map((el) => el.getBoundingClientRect()).filter((box) => box.width && box.height);
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], b = boxes[j];
            if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hits++;
          }
        }
        return { hits, wide: root.scrollWidth > root.clientWidth };
      });
      assert.deepEqual(overlap, { hits: 0, wide: false });

      // One the home node could not keep: said here, and the row goes back to what is kept.
      await page.route("**/api/settings", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
      await model.click();
      await page.getByRole("option", { name: /^DeepSeek Flash/ }).click();
      await pane.getByRole("alert").waitFor();
      await page.waitForFunction(() => document.querySelector("#set-pane-models .model-select")?.textContent?.includes("GPT-5.4"));
      await shot("refused");

      // No sign-ins and no keys here, and none asked for.
      assert.equal(await pane.getByText(say("models.onMac")).count(), 1);
      assert.equal(await pane.getByText(say("models.keys"), { exact: true }).count(), 0);
      assert.deepEqual(asked, []);
      await context.close();
    }
  });
}
