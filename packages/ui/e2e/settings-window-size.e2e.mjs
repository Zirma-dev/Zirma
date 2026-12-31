/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/settings-window-size.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Settings → General → Default window size,
 * with a stand-in for the Mac app: the three sizes, which one it is and what it comes to on this screen; choosing one
 * tells the app at once, choosing the chosen one again does too (the window was dragged since), and what the app
 * refuses is said. In a browser, and in an app from before it could, the row is not there. In Chinese and English, light
 * and dark, at the Mac window's narrowest too, no words overlapping or past the edge. The window itself is in
 * packages/desktop/test/window-size.e2e.ts. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { translate } from "@zirma/words/dict";
import { chrome, throwawayWorld } from "./browser.mjs";

/** The app's side: a screen with room for all but the large size's height. */
const app = (withWindow) => {
  const sizes = { small: [1120, 760], standard: [1460, 920], large: [1720, 960] };
  let size = "standard";
  window.asked = [];
  window.refuse = false;
  const nothing = () => () => {};
  window.alfredDesktop = {
    deviceId: "mac-test.window", onFocusRun: nothing, onFocusComposer: nothing, onAttention: nothing,
    ...(withWindow ? { window: {
      size: async () => ({ size, width: sizes[size][0], height: sizes[size][1] }),
      setSize: async (next) => { window.asked.push(next); if (window.refuse) throw new Error("The window did not answer"); size = next; },
    } } : {}),
  };
};

for (const locale of ["zh", "en"]) {
  test(`Settings (${locale}): the Mac app's default window size`, async (t) => {
    const say = (key, vars) => translate(locale, key, vars);
    const browser = await chrome(t);
    const { serve } = throwawayWorld(t, "settings-window-size");
    const { home, base } = await serve({ modules: [] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const open = async (width, colorScheme, stand) => {
      const context = await browser.newContext({ viewport: { width, height: 800 }, locale: locale === "en" ? "en-US" : "zh-CN", colorScheme });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      if (stand !== undefined) await page.addInitScript(app, stand);
      await page.goto(`${base}/#p=core.settings`);
      await page.getByRole("radiogroup", { name: say("settings.sendKey") }).waitFor();
      return page;
    };

    for (const [width, colorScheme] of [[1460, "light"], [720, "dark"]]) {
      const page = await open(width, colorScheme, true);
      const group = page.getByRole("radiogroup", { name: say("settings.windowSize") });
      const row = page.locator(".set-row").filter({ has: group });
      const pick = (size) => group.getByRole("radio", { name: say(`settings.windowSize.${size}`), exact: true });
      const says = async (size, across, down) => {
        await row.locator(".set-note", { hasText: say("settings.windowSize.note", { width: across, height: down }) }).waitFor();
        assert.equal(await group.locator("[aria-checked=true]").textContent(), say(`settings.windowSize.${size}`));
      };
      await says("standard", 1460, 920);
      await pick("large").click();
      await says("large", 1720, 960);
      await pick("large").click();
      await pick("small").click();
      await says("small", 1120, 760);
      assert.deepEqual(await page.evaluate(() => window.asked), ["large", "large", "small"]);

      const untidy = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll(".set-general .set-name, .set-general .set-note, .set-general [role=radio]")].filter((el) => el.getClientRects().length).map((el) => ({ el, r: el.getBoundingClientRect() }));
        const bad = boxes.filter(({ r }) => r.left < 0 || r.right > innerWidth).map(({ el }) => `outside: ${el.textContent}`);
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i].r, b = boxes[j].r;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push(`${boxes[i].el.textContent} | ${boxes[j].el.textContent}`);
        }
        return bad;
      });
      assert.deepEqual(untidy, []);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `settings-window-size-${locale}-${width}.png`) });

      await page.evaluate(() => { window.refuse = true; });
      await pick("standard").click();
      await page.locator(".set-general .problem").waitFor();
      await says("small", 1120, 760);
    }

    for (const stand of [undefined, false]) {
      const page = await open(1280, "light", stand);
      assert.equal(await page.getByRole("radiogroup", { name: say("settings.windowSize") }).count(), 0, stand === undefined ? "a browser has no window of ours" : "an older app cannot size its window");
    }
  });
}
