/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/links-places-add.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). links.md §4.1: what is added to the
 * places is found among the links already kept, or is an address. Also: a black icon is seen on a dark tile. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createLinksModule, ensureTopic, listClips, listPlaces, pinPlace, removeLink, saveClip, updatePlace } from "@zirma/module-links";
import { chrome, throwawayWorld } from "./browser.mjs";

const BLACK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#181717"/></svg>`;

test("Places: words find a link already kept, and an address is pinned as it is", async (t) => {
  const browser = await chrome(t);
  const icons = async () => ({ type: "image/svg+xml", bytes: new TextEncoder().encode(BLACK) });
  const links = createLinksModule({ fetcher: async (url) => ({ url }), icons, covers: async () => null });
  const { serve } = throwawayWorld(t, "links-places-add");
  const { home, base } = await serve({ modules: [links] });
  const world = home.world;
  const work = ensureTopic(world, { name: "Work" });
  const figma = pinPlace(world, { url: "https://design.example.com", title: "Design board" }).place;
  updatePlace(world, figma.id, { pinned: false, topicId: work.id });
  saveClip(world, { url: "https://example.org/design-guide", title: "A design guide with a title long enough to run past the end of a narrow row", topicId: work.id });
  for (let i = 0; i < 12; i++) saveClip(world, { url: `https://example.org/many-${i}`, title: `Design note ${i}` });
  const shots = process.env.SHOTS;
  const pinned = () => listPlaces(world).filter((place) => !place.unpinned).map((place) => place.title);

  for (const locale of ["en", "zh"]) for (const width of [1180, 375]) {
    updateSettings(world, { locale, firstRunAt: new Date().toISOString() });
    const zh = locale === "zh";
    const w = zh ? { add: "添加", none: "链接里没有，可以贴网址", pin: "钉上" } : { add: "Add", none: "Not in Links. Paste its address", pin: "Pin" };
    const page = await browser.newPage({ viewport: { width, height: 800 }, locale: zh ? "zh-CN" : "en-US", colorScheme: "dark" });
    page.setDefaultTimeout(5000);
    await page.goto(`${base}/#p=link.list`);
    const band = page.locator(".lk-place-band");
    const add = band.getByRole("button", { name: w.add, exact: true });
    const field = band.locator(".lk-add input").first();
    const rows = band.locator(".lk-add-found li");
    const shot = (name) => shots && page.screenshot({ path: join(shots, `places-add-${name}-${locale}-${width}.png`) });
    const fits = async (when) => {
      const wrong = await page.evaluate(() => {
        const root = document.querySelector(".lk-place-band");
        const boxes = [...root.querySelectorAll(".lk-add > *, .lk-add-none")].map((el) => el.getBoundingClientRect());
        const over = boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
        return { over, wide: root.scrollWidth > root.clientWidth + 1 };
      });
      assert.deepEqual(wrong, { over: false, wide: false }, `${when} (${locale} ${width})`);
    };

    // Only the field until an address is in it; what no link has is said.
    await add.click();
    assert.equal(await band.locator(".lk-add > *").count(), 1);
    await field.fill("zzz");
    await band.getByText(w.none).waitFor();
    await fits("nothing found");

    // A site kept in the tree alone comes before what was saved; a press pins it, and the field goes.
    await field.fill("design");
    await rows.first().waitFor();
    assert.match(await rows.first().innerText(), /^Design board/);
    assert.equal(await rows.count(), 14);
    await fits("links found");
    await shot("found");
    await rows.first().getByRole("button").click();
    await band.locator("a.lk-place", { hasText: "Design board" }).waitFor();
    assert.equal(await band.locator(".lk-add").count(), 0);

    // There already: ticked, and not to be pressed. Enter takes the first that is not there yet.
    await add.click();
    await field.fill("design");
    assert.equal(await rows.first().getByRole("button").isDisabled(), true);
    await field.fill("design guide");
    await field.press("Enter");
    await band.locator("a.lk-place[href='https://example.org/design-guide']").waitFor();
    assert.equal(listClips(world).filter((clip) => clip.url.endsWith("/design-guide")).length, 1, "what was saved stays saved");

    // An address, with a name of its own.
    await add.click();
    await field.fill("canvas.example.edu");
    await band.locator(".lk-add .short").fill("Canvas");
    await fits("an address");
    await shot("address");
    await band.getByRole("button", { name: w.pin, exact: true }).click();
    await band.locator("a.lk-place", { hasText: "Canvas" }).waitFor();
    assert.deepEqual(pinned().slice(3).map((title) => title.slice(0, 14)), ["Design board", "A design guide", "Canvas"]);

    // A black icon on a dark tile stands on a light chip.
    const icon = band.locator("a.lk-place", { hasText: "Canvas" }).locator("img.lk-icon");
    await icon.waitFor();
    assert.notEqual(await icon.evaluate((img) => getComputedStyle(img).backgroundColor), "rgba(0, 0, 0, 0)");
    await shot("pinned");

    for (const place of listPlaces(world).filter((one) => ["Canvas"].includes(one.title) || one.url.endsWith("/design-guide"))) removeLink(world, place.id);
    updatePlace(world, figma.id, { pinned: false });
    await page.close();
  }
});
