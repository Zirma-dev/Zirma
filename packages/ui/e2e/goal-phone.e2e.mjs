/** Goals on a phone (docs/design/desk.md §17.9), on a touch screen at 390px and at 320px: reached from the menu like
 * every page, and an open goal's overview in one column. The user's sentence, the to-dos, its notes with the latest first, and
 * its links: a phone has no side to list them. There is no middle for two, so there are no workbenches: a page opens on the
 * notes' own page, with the to-do in progress over it, and a link in the user's own browser. The goal's card opens by its
 * name. A question in the bar goes to the goal's main thread. Nothing overlaps or leaves the page, in
 * Chinese and English. A real home node on a throwaway world, with a stand-in for the model (goalWorld.mjs). Run with
 * Chrome installed and ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalWorld } from "./goalWorld.mjs";

const SAID = {
  zh: { goals: "目标", links: "链接", off: "从这个主题拿掉", add: "添加链接", more: "还有 2 个", next: "接下来", why: "我为什么要它" },
  en: { goals: "Goals", links: "Links", off: "Take out of this folder", add: "Add a link", more: "2 more", next: "Next", why: "Why I want it" },
};
const NEW = "https://notes.example.net/a-new-one";

for (const [locale, width, colorScheme] of [["zh", 390, "light"], ["en", 320, "dark"]]) {
  test(`A goal on a phone (${locale}, ${width}px, ${colorScheme}): its overview, used by touch`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width, height: 780, colorScheme, phone: true, shots: "phone" });
    const { page, w, goal, becomes } = world, said = SAID[locale];
    const links = () => world.listed(said.links), notes = () => world.listed(w.notes);
    // From Today, by the menu: the folders, and into this one.
    await page.goto(world.base);
    await page.locator(".dock-tabs button").first().tap();
    await page.locator(".nav-item", { hasText: said.goals }).tap();
    await page.locator(".goals").getByText(w.name).waitFor();
    await world.tidy("the folders on a phone");
    await page.locator(".goals").getByText(w.name).tap();
    await becomes(world.item, goal);
    // (The window opened anew: a page opened from the menu has the ask bar out already.)
    await page.goto("about:blank");
    await world.go();
    await page.locator(".ov-todo").first().waitFor();
    // The goal's name, the sentence, the to-dos; its notes, the one from elsewhere among them, and its links. No picture of a
    // workbench, no side.
    assert.equal(await page.locator(".dk-chip b").textContent(), w.name);
    assert.equal(await page.locator(".ov-head h1").textContent(), w.sentence);
    assert.deepEqual((await world.todos()).slice(0, 5), w.todos.slice(0, 5));
    await becomes(links, [w.links[0], w.links[1]]);
    assert.deepEqual(await notes(), [w.outside, w.draft, w.loss, w.week, w.symbols], "the latest first");
    await page.locator(`.ov section[aria-label="${w.notes}"] .ov-more-line`, { hasText: said.more }).tap();
    assert.deepEqual((await notes()).slice(5), [w.papers, w.derive]);
    assert.equal(await page.locator(".ov-card, .dk, .gl-top").count(), 0);
    await world.tidy("the overview on a phone");
    await world.shot("1-overview");

    // The last of it stands clear of the bar at the foot.
    const dock = page.locator(".dock").first();
    await page.locator(".nt-scroll").evaluate((one) => { one.scrollTop = one.scrollHeight; });
    const [last, foot] = [await page.locator(".ov-item").last().boundingBox(), await dock.boundingBox()];
    assert.ok(last.y + last.height <= foot.y, `${last.y + last.height} over ${foot.y}`);
    await world.tidy("its foot");

    // One from elsewhere is taken off, and put back where it stood; a page of the folder is the goal's by being there.
    const more = (name) => world.line(name).locator("[aria-haspopup=menu]");
    assert.equal(await more(w.loss).count(), 0);
    await more(w.links[0]).tap();
    await page.locator("[role=menuitem]").first().waitFor();
    assert.deepEqual(await page.locator("[role=menuitem]").allTextContents(), [said.off]);
    await world.tidy("what can be done with a link");
    await world.choose(said.off);
    await becomes(links, [w.links[1]]);
    await world.told(w.links[0], true);
    await becomes(links, [w.links[0], w.links[1]]);
    // One more: what Links has is offered, an address typed is kept there and is the goal's.
    await page.getByRole("button", { name: said.add }).tap();
    await page.locator(".gl-pick-row", { hasText: w.links[2] }).waitFor();
    await world.tidy("adding a link");
    await world.shot("2-add");
    await page.locator(".gl-pick input").first().fill(NEW);
    await page.locator(".gl-pick input").first().press("Enter");
    await becomes(async () => (await links()).length, 3);
    assert.ok(world.clips().includes(NEW));
    await page.keyboard.press("Escape");
    await page.locator(".gl-pick").waitFor({ state: "detached" });

    // A link opens in the user's own browser; a page on the notes' own page, one step under the overview.
    await world.line(w.links[1]).locator(".ov-item-main").tap();
    await becomes(async () => world.opened.length, 1);
    await world.mark(w.todos[3]);
    await page.locator(".ov-doing").waitFor();
    await world.line(w.derive).locator(".ov-item-main").tap();
    await page.locator(".notes[data-scope] .nt-title").waitFor();
    assert.equal(await page.locator(".nt-title").inputValue(), w.derive);
    assert.equal(await world.item(), `${goal}/p/${w.derive}`);
    assert.equal(await page.locator(".dk-sheet, .ov").count(), 0);
    // Over it, the to-do in progress: its list, another marked there, and ticked.
    await becomes(world.now, [w.todos[3]]);
    await world.tidy("a page on a phone");
    await world.shot("3-page");
    await page.locator(".gl-now-open").tap();
    await page.locator(".gl-next").waitFor();
    await world.tidy("the list over a page on a phone");
    await world.shot("4-list");
    await world.mark(w.todos[0]);
    await page.locator(".gl-next").waitFor({ state: "detached" });
    await becomes(world.now, [w.todos[0]]);
    // In progress, it has the place of the path, which is there again once none is.
    const path = page.locator(".nt-crumbs");
    assert.equal(await path.isVisible(), false);
    await page.locator(".gl-now .ov-tick").tap();
    await becomes(world.now, [said.next]);
    await path.waitFor();
    await world.tidy("a page on a phone, and nothing in progress");
    await world.shot("5-path");
    await world.go();
    await page.locator(".ov").waitFor();

    // Asked in the bar: it is asked of the goal, in its main thread.
    await page.locator(".dock-zirma").tap();
    await page.locator(".ask-form [role=combobox]").last().fill(w.ask);
    await page.keyboard.press("Enter");
    await becomes(async () => world.asked.length, 1);
    assert.deepEqual([world.asked[0].goal, world.asked[0].context.view, world.asked[0].context.open.id], [w.ask, "goal.home", world.inFolder(w.overviewPage)]);
    await world.go();
    await page.locator(".ov").waitFor();

    // The goal's own card, by its name.
    await page.locator(".dk-chip").tap();
    await page.locator(".gl-card").getByText(said.why).waitFor();
    await world.tidy("the goal's card");
    assert.deepEqual(world.broke, []);
  });
}
