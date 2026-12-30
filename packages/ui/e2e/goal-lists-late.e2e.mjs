/** What is done in a goal is there at once, and the home node's lists follow: how long they take changes nothing
 * (docs/design/goals-before-merge.md §3). While they are late, a page just made or renamed is open and not taken for one
 * that is gone, and a folder stays where it was put. Once they are here, they are believed: what another window did since
 * shows, over what was done in this one, and a page that is gone leaves the middle at once. A real home node on a
 * throwaway world (goalWorld.mjs). Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalWorld } from "./goalWorld.mjs";

/** No state reaches the page until the test says so. */
async function lateLists(page) {
  let go;
  const may = new Promise((done) => { go = done; });
  await page.route("**/api/state**", async (route) => { await may; await route.fallback().catch(() => undefined); });
  return { async come() { go(); await page.unroute("**/api/state**"); } };
}
/** A minute goes by, by the page's own clock. */
const aMinute = (page) => page.evaluate(() => { const now = Date.now; Date.now = () => now() + 60_000; });
const gone = (page) => page.locator(".dk-sheet .nt-banner[role=alert]").count();

for (const [locale, width] of [["en", 1280], ["zh", 1100]]) {
  test(`Lists that come late (${locale}, ${width}px): a page made, then renamed, stays open and is written on, a minute on too`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width }), { page, w, op } = world;
    await world.go();
    await world.press(w.papers);
    await world.shows([`${w.papers}:use`]);
    let lists = await lateLists(page);
    // A file let go on the middle is a page of the folder.
    await world.dropFrom(".dk-sheet", { files: [["Handed out.md", "text/markdown", "Words of the hand-out"]] }, ["dragenter", "dragover"]);
    await page.locator(".dk-zone").first().waitFor();
    await world.dropFrom(".dk-zone", { files: [["Handed out.md", "text/markdown", "Words of the hand-out"]] });
    await world.becomes(async () => (await world.middle()).some((one) => one.startsWith("Handed out")), true, "it opens");
    const open = page.locator(".dk-sheet").filter({ has: page.locator(".ProseMirror", { hasText: "Words of the hand-out" }) });
    await aMinute(page);
    await open.locator(".ProseMirror").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" and more");
    await world.becomes(() => world.file(world.inFolder("Handed out")).includes("and more"), true, "written on");
    assert.equal(await gone(page), 0, "not said to be gone");
    await lists.come();
    await world.becomes(async () => (await world.group(w.notes)).some((one) => one.startsWith("Handed out")), true, "listed");

    lists = await lateLists(page);
    await open.locator(".nt-title").fill("Handed out twice");
    await open.locator(".nt-title").press("Enter");
    await world.becomes(() => world.there(world.inFolder("Handed out twice")), true, "renamed");
    await aMinute(page);
    await open.locator(".ProseMirror").click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" and again");
    await world.becomes(() => world.file(world.inFolder("Handed out twice")).includes("and more and again"), true, "written on under its new name");
    assert.equal(await gone(page), 0);
    assert.ok((await world.middle()).some((one) => one.startsWith("Handed out twice")), "it is still open");

    // Deleted elsewhere as soon as it is listed, it is said to be gone.
    await lists.come();
    await world.becomes(async () => (await world.group(w.notes)).some((one) => one.startsWith("Handed out twice")), true, "listed");
    await op("note.delete", { id: world.inFolder("Handed out twice") });
    await world.becomes(() => gone(page), 1, "said at once");
    assert.deepEqual(world.broke, []);
  });

  test(`Lists that come late (${locale}, ${width}px): a page that went while the goal was closed leaves the middle at once`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width }), { page, w, op } = world;
    await world.go();
    await world.press(w.papers);
    await world.shows([`${w.papers}:use`]);
    const at = await page.evaluate(() => location.hash);
    // By the page's own clock no time goes by: only the list says that the page is gone.
    await page.addInitScript(() => { const at = Date.now(); Date.now = () => at; });
    await page.goto("about:blank");
    await op("note.delete", { id: world.inFolder(w.papers) });
    await page.goto(`${world.base}/${at}`);
    await world.becomes(world.item, world.goal, "the overview is open, and the address says so");
    await world.shows([], "nothing is out");
    assert.deepEqual(world.broke, []);
  });

  test(`Lists that come late (${locale}, ${width}px): a folder stays where it was put until they do, and then stands where another window put it`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width }), { page, op } = world;
    const ids = Object.fromEntries(await Promise.all(["Alpha", "Beta"].map(async (name) => [name, (await op("goal.create", { name })).id])));
    const drawn = () => page.locator(".gl-folder .gl-folder-name").allTextContents();
    const folder = (name) => page.locator(".gl-folder").filter({ has: page.locator(".gl-folder-name", { hasText: new RegExp(`^${name}$`) }) }).locator(".gl-f-open");
    await page.goto(`${world.base}/#p=goal.home`);
    await folder("Beta").waitFor();
    const first = (await drawn())[0];
    assert.notEqual(first, "Beta");
    const lists = await lateLists(page), start = await folder("Beta").boundingBox(), end = await folder(first).boundingBox();
    const answered = page.waitForResponse("**/api/ops/goal.place");
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 12, start.y + start.height / 2 + 4, { steps: 3 });
    await page.mouse.move(end.x + 8, end.y + end.height / 2, { steps: 10 });
    await page.mouse.up();
    await world.becomes(async () => (await drawn())[0], "Beta");
    await answered;
    const put = await drawn();
    await page.waitForTimeout(2600);
    assert.deepEqual(await drawn(), put, "still where it was put");
    // Another window put another first since.
    await op("goal.place", { library: world.library(), ids: [ids.Alpha, ids.Beta, world.goal], into: { id: ids.Alpha, group: null } });
    await lists.come();
    await world.becomes(async () => (await drawn())[0], "Alpha", "as the home node has it by now");
    assert.deepEqual(world.broke, []);
  });

  test(`Lists that come late (${locale}, ${width}px): a workbench renamed here, then in another window, has the later name`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width }), { page, w, op } = world;
    await world.go();
    await page.locator(".ov-card").first().waitFor();
    await world.menu(world.picture(w.benches.first));
    await page.locator("[role=menuitem]", { hasText: { en: "Rename", zh: "改名" }[locale] }).first().click();
    await world.named("Named here");
    await world.becomes(async () => (await world.benches()).some((one) => one.name === "Named here"), true, "kept by the home node");
    await op("goal.bench_change", { id: world.goal, bench: "first", name: "Named elsewhere" });
    await world.becomes(async () => (await world.pictures()).filter((one) => one.startsWith("Named")), ["Named elsewhere"]);
    assert.deepEqual(world.broke, []);
  });
}
