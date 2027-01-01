/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/attach-order.e2e.mjs
 * (ZIRMA_UI_DIR=<folder> tests a build made elsewhere). Files picked together go up at the same time and are in at
 * different moments: a small one before a large one. The message goes, and is shown again, with them in the order they
 * were picked, so "the first one" is the one the user means. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { chrome, throwawayWorld } from "./browser.mjs";

const file = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`What ${name} says`) });

test("Files picked together are sent in the order they were picked, whichever was in first", async (t) => {
  const browser = await chrome(t);
  const { serve } = throwawayWorld(t, "attach-order");
  const got = [];
  const { home, base } = await serve({ modules: [], engine: { async submit(request) { got.push((request.attachments ?? []).map((one) => one.name)); return { reply: "Compared." }; } } });
  updateSettings(home.world, { locale: "en", firstRunAt: new Date().toISOString() });
  const page = await browser.newPage({ viewport: { width: 1180, height: 790 } });
  page.setDefaultTimeout(8000);
  // The first file's upload is held until the others are in.
  const held = Promise.withResolvers();
  await page.route("**/api/files?name=first.txt", async (route) => { await held.promise; await route.continue(); });
  await page.goto(`${base}/#p=core.chat`);
  await page.getByRole("button", { name: "New conversation", exact: true }).last().click();
  const box = page.locator(".composer:visible").last();
  await box.locator("textarea").waitFor();
  await page.waitForFunction(() => !document.querySelector(".workspace")?.dataset.moving);
  await box.locator("input[type=file]").setInputFiles(["first.txt", "second.txt", "third.txt"].map(file));
  await box.locator(".attach-chip[data-state=ready]").nth(1).waitFor();
  held.resolve();
  await box.locator(".attach-chip[data-state=ready]").nth(2).waitFor();
  const picked = await box.locator(".attach-name").allTextContents();
  assert.deepEqual(picked, ["first.txt", "second.txt", "third.txt"]);
  await box.locator("textarea").fill("Is the first one newer than the others?");
  await box.locator("textarea").press("Enter");
  await page.locator(".reply-text:visible").getByText("Compared.").waitFor();
  assert.deepEqual(got, [picked]);
  // Read back from the home node, not what the page still had from sending it.
  await page.reload();
  await page.locator(".sent-files:visible .attach-name").first().waitFor();
  assert.deepEqual(await page.locator(".sent-files:visible .attach-name").allTextContents(), picked);
});
