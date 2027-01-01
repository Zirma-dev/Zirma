/** Tab on a list item just made, with nothing typed in it yet, does not stop the page being saved (it used to: "this
 * page was not saved: it would read back differently"), nor does Tab in a numbered list, where the nested item keeps
 * its 2. Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, throwawayWorld } from "./browser.mjs";

for (const [locale, width] of [["zh", 390], ["en", 1100]]) {
  test(`Notes (${locale}, ${width}px): Tab on an empty list item is saved`, async (t) => {
    const browser = await chrome(t);
    const { dataDir, serve } = throwawayWorld(t, "notes-nested-item");
    const root = join(dataDir, "Notes");
    const { home, base, op } = await serve({ modules: [createNotesModule({ defaultRoot: root })] });
    await op("note.create", { title: "Log" });
    const file = join(root, "Log.md");
    appendFileSync(file, "\nRename it?\n\n- [ ] Look at the editors\n");
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });

    const touch = width < 500;
    const page = await browser.newPage({ viewport: { width, height: 740 }, isMobile: touch, hasTouch: touch, locale });
    page.setDefaultTimeout(5000);
    await page.goto(base + "/#p=note.list");
    const row = page.locator(".nt-row", { hasText: "Log" });
    if (touch) await row.tap(); else await row.click();
    const saved = async (end, what) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !readFileSync(file, "utf8").endsWith(end)) await page.waitForTimeout(100);
      assert.ok(readFileSync(file, "utf8").endsWith(end), `${what}: ${JSON.stringify(readFileSync(file, "utf8"))}`);
      assert.equal(await page.locator(".nt-banner").count(), 0, `${what}: no 'not saved' banner`);
    };

    // A bullet under the to-do, Tab, and nothing typed: the page in the report.
    const todo = page.locator(".nt-item.nt-task .nt-item-text");
    if (touch) await todo.tap(); else await todo.click();
    await page.keyboard.press("End");
    // On a narrow page End stops before the last letter of a to-do with its button beside it: one step more.
    if (await todo.evaluate((el) => getSelection().focusOffset < el.textContent.length)) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("- ");
    await page.keyboard.press("Tab");
    await saved("- [ ] Look at the editors\n\n  - \n", "an empty bullet under a to-do");
    await page.keyboard.type("One");
    await saved("- [ ] Look at the editors\n  - One\n", "with words");

    // A numbered list after it: Enter, Tab, and words in the nested item.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("1. First");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await saved("1. First\n\n   2. \n", "an empty number under a number");
    await page.keyboard.type("Second");
    await saved("1. First\n\n   2. Second\n", "a number with words under a number");

    // Opened again, the lists are as they were left.
    await page.reload();
    await page.locator(".nt-doc").waitFor();
    assert.deepEqual(await page.locator(".nt-item").evaluateAll((items) => items.map((item) => [item.className.match(/nt-(task|bullet|ordered)/)?.[1], item.style.getPropertyValue("--depth"), item.querySelector(".nt-item-text").textContent.trim()])),
      [["task", "0", "Look at the editors"], ["bullet", "1", "One"], ["ordered", "0", "First"], ["ordered", "1", "Second"]]);
  });
}
