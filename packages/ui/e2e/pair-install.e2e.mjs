/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/pair-install.e2e.mjs
 * The page a pairing link opens can be installed as an app from Chrome (an Android phone, a computer), as any other
 * page of Zirma can: Chrome itself is asked what stands in the way. What an iPhone gets instead is in
 * packages/server/test/remote.test.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, throwawayWorld } from "./browser.mjs";

test("Chrome can install Zirma from the page a pairing link opens", async (t) => {
  const browser = await chrome(t);
  const { base } = await throwawayWorld(t, "pair-install").serve({ modules: [] });
  const inTheWay = async (path) => {
    const page = await browser.newPage();
    await page.goto(`${base}${path}`);
    const { installabilityErrors } = await (await page.context().newCDPSession(page)).send("Page.getInstallabilityErrors");
    await page.close();
    // The test's browser windows are private ones, which install nothing.
    return installabilityErrors.map((error) => error.errorId).filter((id) => id !== "in-incognito");
  };
  assert.deepEqual(await inTheWay("/"), []);
  assert.deepEqual(await inTheWay("/?pair=ABCDEFGH"), []);
});
