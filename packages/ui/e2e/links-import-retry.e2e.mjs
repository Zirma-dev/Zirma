/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/links-import-retry.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Bookmarks go in part by part (links.md
 * §4.10.4). A part that failed, or went in with its answer lost, is tried again from the same card: the line then says
 * how many the whole import brought, and Undo takes all of them back. Another file is another import. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createLinksModule } from "@zirma/module-links";
import { chrome, throwawayWorld } from "./browser.mjs";

/** What goes in one part (modules/links/src/bookmarks.ts IMPORT_CHUNK). */
const PART = 150;
const WORDS = { en: { bring: /Import bookmarks/, undo: "Undo", undone: "Import undone" }, zh: { bring: /导入书签/, undo: "撤销", undone: /撤销了/ } };

for (const [locale, width, lost] of [["en", 1180, false], ["zh", 390, true]]) {
  test(`an import that broke off is finished and undone as one (${locale}, ${width}px, ${lost ? "the answer lost" : "the part refused"})`, async (t) => {
    const words = WORDS[locale];
    const browser = await chrome(t);
    const links = createLinksModule({ fetcher: async (url) => ({ url }), icons: async () => null, covers: async () => null });
    const { serve } = throwawayWorld(t, "links-import");
    const { home, base } = await serve({ modules: [links] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const count = () => home.world.db.prepare("SELECT count(*) AS n FROM link_items WHERE url LIKE 'https://reading.example.com/%'").get().n;
    const file = (from, to) => ({
      name: "bookmarks.html", mimeType: "text/html",
      buffer: Buffer.from(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>\n${Array.from({ length: to - from }, (_, n) => `<DT><A HREF="https://reading.example.com/notes/item/${from + n}">Reference ${from + n}</A>`).join("\n")}\n</DL>`),
    });

    const page = await browser.newPage({ viewport: { width, height: 820 }, ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
    page.setDefaultTimeout(8000);
    const errors = [], ids = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => { if (request.url().endsWith("/api/ops/link.import")) ids.push(request.postDataJSON().input.importId); });
    await page.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
    const bring = async (bookmarks) => {
      await page.locator(".lk-more-wrap > button").first().click();
      await page.getByRole("menuitem", { name: words.bring }).click();
      await page.locator(".li-sheet input[type=file]").setInputFiles(bookmarks);
    };
    const go = page.locator(".li-sheet footer .solid"), told = page.locator(".tell");

    await page.goto(`${base}/#p=link.list`);
    await bring(file(0, PART + 1));
    let broken = false;
    await page.route("**/api/ops/link.import", async (route) => {
      if (broken || route.request().postDataJSON().input.entries.length > 1) return route.continue();
      broken = true;
      if (lost) await route.fetch();
      await route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } });
    });
    await go.click();
    await page.locator(".li-sheet [role=alert]").waitFor();
    assert.equal(count(), lost ? PART + 1 : PART);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `links-import-broke-${locale}-${width}.png`) });
    await go.click();
    await told.filter({ hasText: String(PART + 1) }).waitFor();
    assert.equal(count(), PART + 1);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `links-import-done-${locale}-${width}.png`) });
    await told.getByRole("button", { name: words.undo, exact: true }).click();
    await told.filter({ hasText: words.undone }).waitFor();
    assert.equal(count(), 0, "all of it is taken back");
    assert.equal(new Set(ids).size, 1, "one file, one import");

    await bring(file(200, 203));
    await go.click();
    await told.filter({ hasText: "3" }).waitFor();
    assert.deepEqual([count(), new Set(ids).size], [3, 2], "another file is another import");
    assert.deepEqual(errors, []);
  });
}
