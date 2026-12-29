/** Nothing done in a goal is lost or done elsewhere than where it was meant (docs/design/desk.md §17.4), when the home
 * node is slow, a request fails, or the user is quicker than an answer: a page's name still being saved, a file still
 * being read in, a sentence and a to-do that cannot be kept, a folder still being put in its place, a drag given up with
 * Esc, a question not sent yet, a fold made in another window. And where the cursor is once a menu, or a name's field, is
 * gone. A real home node on a throwaway world (goalWorld.mjs). Run with Chrome installed and ZIRMA_UI_DIR pointing at a
 * Vite build. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalWorld } from "./goalWorld.mjs";

/** The home node answers `path` only once the test says so; `asked`: how many times it was asked. */
async function slow(page, path) {
  let go;
  const may = new Promise((done) => { go = done; }), state = { asked: 0 };
  await page.route(path, async (route) => { if (route.request().method() !== "POST") return route.continue(); state.asked += 1; await may; await route.continue().catch(() => undefined); });
  return { state, async answer() { go(); await page.unroute(path); } };
}
/** The one with the cursor: its name for those who hear the page. */
const cursor = (page) => page.evaluate(() => { const one = document.activeElement; return one === document.body ? null : one.getAttribute("aria-label") ?? one.textContent.trim(); });

test("Quicker than the home node (en, 1280px): a page renamed and another opened at once; a file let go and another page opened; each is where it was meant, and no word is lost", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, w } = world;
  await world.go();
  await world.press(w.papers);
  await world.shows([`${w.papers}:use`]);
  // The name is on its way while another page is opened, and written on.
  const naming = await slow(page, "**/api/ops/note.move");
  await page.locator(".nt-title").fill("Papers read");
  await world.press(w.loss);
  await world.shows([`${w.loss}:use`]);
  await page.locator(".dk-sheet .ProseMirror").click();
  await page.keyboard.type("written while the name was on its way ");
  await naming.answer();
  await page.keyboard.type("and after");
  await world.becomes(() => world.there(world.inFolder("Papers read")), true, "the page has its new name");
  await world.becomes(() => world.file(world.inFolder(w.loss)).includes("written while the name was on its way and after"), true, "every word is in the page opened since");
  assert.deepEqual(await world.middle(), [`${w.loss}:use`], "and it is still the one open");

  // A file is read in while another page is opened: it does not take that one's place, nor count as a step for ‹.
  const reading = await slow(page, /\/api\/notes\/drop/);
  await world.dropFrom(".dk-sheet", { files: [["Handed out.md", "text/markdown", "Words of the hand-out"]] }, ["dragenter", "dragover"]);
  await page.locator(".dk-zone").first().waitFor();
  await world.dropFrom(".dk-zone", { files: [["Handed out.md", "text/markdown", "Words of the hand-out"]] });
  await world.press(w.symbols);
  await world.shows([`${w.symbols}:use`]);
  assert.ok(reading.state.asked > 0, "the file is on its way");
  await reading.answer();
  await world.becomes(async () => (await world.group("Notes")).some((one) => one.startsWith("Handed out")), true, "it is one of the folder's notes");
  await page.waitForTimeout(300);
  assert.deepEqual(await world.middle(), [`${w.symbols}:use`]);
  assert.deepEqual(world.broke, []);
});

test("What cannot be kept (en, 1180px): the sentence is there to be tried again; a to-do is made once, whatever failed after it", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1180 }), { page } = world;
  await world.go();
  await page.locator(".ov-card").first().waitFor();
  await page.route("**/api/ops/goal.update", (route) => route.fulfill({ status: 500, json: { error: "broken" } }));
  await page.locator("button.ov-for").click();
  await page.locator("textarea.ov-for").fill("A sentence I thought about for a while");
  await page.keyboard.press("Enter");
  await page.locator(".tell").first().waitFor();
  assert.equal(await page.locator("textarea.ov-for").inputValue(), "A sentence I thought about for a while", "what was written stays in its place");
  await page.unroute("**/api/ops/goal.update");
  await page.locator("textarea.ov-for").press("Enter");
  await world.becomes(() => page.locator(".ov-head h1").textContent(), "A sentence I thought about for a while");

  const named = async () => (await (await fetch(`${world.base}/api/state`)).json()).modules.todo.todos.filter((one) => one.title === "Hand it in").length;
  await page.route("**/api/ops/goal.todo_add", (route) => route.fulfill({ status: 500, json: { error: "broken" } }));
  const field = page.locator(".ov-todo-add input");
  await field.fill("Hand it in");
  await field.press("Enter");
  await world.becomes(() => field.inputValue(), "Hand it in", "it is not on the goal yet: the words stay");
  assert.equal(await named(), 0, "no unattached todo remains");
  await page.unroute("**/api/ops/goal.todo_add");
  await field.press("Enter");
  await world.becomes(async () => { const { mine } = (await (await fetch(`${world.base}/api/queries/goal.hands`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: { id: world.goal } }) })).json()).result; return mine.filter((one) => one.title === "Hand it in").length; }, 1);
  assert.equal(await named(), 1, "one to-do, not two");
  // The same words once more are another to-do.
  await world.becomes(() => field.inputValue(), "");
  await field.fill("Hand it in");
  await field.press("Enter");
  await world.becomes(named, 2);
  assert.deepEqual(world.broke, []);
});

test("The shelf (en, 1280px): a folder let go and another opened before it has settled is kept in its place; a drag given up with Esc does nothing, and the next press opens", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, op, w } = world;
  for (const name of ["Alpha", "Beta"]) await op("goal.create", { name });
  const order = async () => (await (await fetch(`${world.base}/api/state`)).json()).modules.goal.goals.map((one) => one.name);
  const drawn = () => page.locator(".gl-folder .gl-folder-name").allTextContents();
  const folder = (name) => page.locator(".gl-folder").filter({ has: page.locator(".gl-folder-name", { hasText: new RegExp(`^${name}$`) }) }).locator(".gl-f-open");
  await page.goto(`${world.base}/#p=goal.home`);
  await folder("Beta").waitFor();
  assert.deepEqual(await drawn(), await order());
  const [first] = await order();
  const hold = async (from, to) => {
    const start = await folder(from).boundingBox(), end = await folder(to).boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 12, start.y + start.height / 2 + 4, { steps: 3 });
    await page.mouse.move(end.x + 8, end.y + end.height / 2, { steps: 10 });
  };
  await hold("Beta", first);
  // Pressed at once, while what was let go still glides to its place.
  await page.mouse.up();
  await page.waitForTimeout(40);
  await folder("Alpha").evaluate((one) => one.click());
  await page.locator(".ov-head h1, .ov-head .ov-for").first().waitFor();
  await world.becomes(async () => (await order())[0], "Beta", "put in its place though the shelf was left at once");

  await page.locator(".gl-back").click();
  await folder("Alpha").waitFor();
  await world.becomes(async () => (await drawn())[0], "Beta");
  const before = await order();
  await hold(w.name, "Beta");
  await page.keyboard.press("Escape");
  // Let go long after, over the very folder it was taken from: that is still the end of the drag, not a press.
  const home = await folder(w.name).boundingBox();
  await page.waitForTimeout(300);
  await page.mouse.move(home.x + home.width / 2, home.y + home.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.deepEqual([await order(), await page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item"))], [before, null], "given up: nothing moved, nothing opened");
  await folder(w.name).click();
  await world.becomes(world.item, world.goal, "and the next press is a press");
  assert.deepEqual(world.broke, []);
});

test("What is kept in the window (zh, 1280px): words in the ask bar stay from one page to another and on the overview; a fold made in another window is not undone", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "zh", width: 1280 }), { page, w, context } = world;
  await world.go();
  await world.press(w.papers);
  // The page is open and has the bar at its foot: the one under the overview is another field, gone in a moment.
  await page.locator(".ask-host textarea").waitFor();
  const bar = page.locator(".ask textarea").first();
  await bar.fill("Half a question");
  await world.becomes(() => bar.inputValue(), "Half a question", "written");
  for (const next of [w.loss, w.overview, w.papers]) {
    await world.press(next);
    await world.becomes(() => bar.inputValue(), "Half a question", next);
  }

  // Another window folds one group, this one then the other: both are folded, and so after a reload.
  context.removeAllListeners("page");
  const other = await context.newPage();
  await other.goto(`${world.base}/#p=goal.home&item=${world.goal}`);
  const fold = (tab, label) => tab.locator(`.gl-group[aria-label="${label}"] .gl-group-fold`);
  await fold(other, w.notes).click();
  await fold(page, w.linksIn).click();
  await page.reload();
  await fold(page, w.notes).waitFor();
  const folded = () => Promise.all([w.notes, w.linksIn].map((label) => fold(page, label).getAttribute("aria-expanded")));
  await world.becomes(folded, ["false", "false"]);
  assert.deepEqual(world.broke, []);
});

test("By the keyboard (en, 1280px): once a row's menu, a name's field or the search is gone, the cursor is back where it was", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, w, row } = world;
  await world.go();
  await row(w.papers).waitFor();
  const more = row(w.papers).locator(".nt-add[aria-haspopup=menu]");
  await row(w.papers).hover();
  await more.focus();
  await page.keyboard.press("Enter");
  await page.locator("[role=menuitem]").first().waitFor();
  // Elsewhere with the pointer: what opened the menu is not drawn any more, so the row itself has the cursor.
  await page.mouse.move(900, 400);
  await page.keyboard.press("Escape");
  await world.becomes(async () => [w.papers, await more.getAttribute("aria-label")].includes(await cursor(page)), true, "after the menu");
  await row(w.papers).hover();
  await more.click();
  await page.locator("[role=menuitem]", { hasText: "Rename" }).click();
  await page.locator(".nt-node-rename").waitFor();
  await page.mouse.move(900, 400);
  await page.keyboard.press("Escape");
  await world.becomes(() => cursor(page), w.papers, "after the name");
  await page.locator("button.ov-for").click();
  await page.keyboard.press("Escape");
  await world.becomes(async () => (await cursor(page)) !== null, true, "after the sentence");

  await row(w.loss).locator(".nt-node-main").focus();
  await page.keyboard.press("Meta+k");
  const search = page.locator(".gl-find input");
  await search.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await search.waitFor({ state: "detached" });
  await world.becomes(() => cursor(page), w.loss, "after the search");
  assert.deepEqual(world.broke, []);
});

for (const locale of ["zh", "en"]) {
  test(`The open overview follows another device's list and merges independent edits (${locale})`, async (t) => {
    const world = await goalWorld(t, { locale, width: 1180, shots: "goal-consistency" });
    const { page, op, goal, w, hand, inFolder, becomes } = world;
    await world.go();
    await becomes(async () => (await hand()).length, 3);
    const items = [{ kind: "page", page: inFolder(w.loss) }];
    await op("goal.list_add", { id: goal, list: "hand", items });
    await becomes(async () => (await hand()).includes(w.loss), true);
    await op("goal.list_take", { id: goal, list: "hand", items });
    await becomes(async () => (await hand()).includes(w.loss), false);

    await page.locator(".gl-settings").click();
    const card = page.locator(".gl-card");
    await card.locator("textarea").nth(1).fill("My new reason");
    await op("goal.update", { id: goal, sentence: "Changed elsewhere" });
    await becomes(() => page.locator(".ov-head h1").textContent(), "Changed elsewhere");
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/ops/goal.update"));
    await card.locator("button[type=submit]").click();
    const patch = (await sent).postDataJSON().input;
    assert.equal(patch.sentence, undefined);
    assert.equal(patch.why, "My new reason");
    await card.waitFor({ state: "detached" });
    const snapshot = await (await fetch(`${world.base}/api/state`)).json();
    assert.equal(snapshot.modules.goal.goals.find((entry) => entry.id === goal).sentence, "Changed elsewhere");
    assert.deepEqual(world.broke, []);
  });

  test(`A lost todo reply survives reloading and retrying without a second todo (${locale})`, async (t) => {
    const world = await goalWorld(t, { locale, width: 1180 });
    const { page, goal, becomes } = world;
    await world.go();
    const field = page.locator(".ov-todo-add input"), title = "Review chapter nine";
    const submit = async () => { await field.fill(title); await field.press("Enter"); };
    const path = "**/api/ops/goal.todo_add";
    await page.route(path, async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.fulfill({ status: 500, json: { error: "lost response" } });
    });
    await submit();
    await page.locator(".tell").first().waitFor();
    await becomes(() => field.inputValue(), title);
    await page.unroute(path);
    await page.reload();
    const reply = page.waitForResponse((r) => r.url().endsWith("/api/ops/goal.todo_add"));
    await submit();
    assert.equal((await (await reply).json()).replayed, true);
    await becomes(() => field.inputValue(), "");
    const snapshot = await (await fetch(`${world.base}/api/state`)).json();
    const hands = await (await fetch(`${world.base}/api/queries/goal.hands`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: { id: goal } }),
    })).json();
    for (const rows of [snapshot.modules.todo.todos, hands.result.mine]) assert.equal(rows.filter((one) => one.title === title).length, 1);
    assert.deepEqual(world.broke, []);
  });
}

test("A to-do said while another is not answered yet (en, 1180px): the same words are a second to-do, and other words do not make the first a new one when it is tried again", async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1180 });
  const { page, becomes } = world;
  await world.go();
  const field = page.locator(".ov-todo-add input");
  const say = async (title) => { await field.fill(title); await field.press("Enter"); };
  const named = async (title) => (await (await fetch(`${world.base}/api/state`)).json()).modules.todo.todos.filter((one) => one.title === title).length;
  // Each is carried out at once; its answer waits here until it is let through, or is lost.
  const answers = [];
  await page.route("**/api/ops/goal.todo_add", async (route) => {
    const response = await route.fetch(), { promise, resolve } = Promise.withResolvers();
    answers.push(resolve);
    await (await promise ? route.fulfill({ response }) : route.fulfill({ status: 500, json: { error: "lost response" } }));
  });
  const answered = async (count) => becomes(async () => answers.length, count);

  await say("Read a page");
  await answered(1);
  await say("Read a page");
  await answered(2);
  assert.equal(await named("Read a page"), 2);
  for (const letThrough of answers.splice(0)) letThrough(true);
  await becomes(() => field.inputValue(), "");

  await say("Copy the notes");
  await answered(1);
  await say("Draw the figure");
  await answered(2);
  const [first, second] = answers.splice(0);
  first(false);
  await becomes(() => field.inputValue(), "Copy the notes", "its words are back, to be tried again");
  second(false);
  await page.locator(".tell").first().waitFor();
  for (const title of ["Copy the notes", "Draw the figure"]) {
    await say(title);
    await answered(1);
    answers.pop()(true);
    await becomes(() => field.inputValue(), "");
    assert.equal(await named(title), 1, title);
  }
  assert.deepEqual(world.broke, []);
});

test("an acknowledged add with a lost reply cannot reverse a later removal after reload", async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1180 });
  const { page, goal, op, w, hand, inFolder, becomes } = world;
  await world.go();
  await becomes(async () => (await hand()).length, 3);
  const path = "**/api/ops/goal.list_add";
  const ids = [];
  let lost = true;
  await page.route(path, async (route) => {
    ids.push(route.request().postDataJSON().requestId);
    if (!lost) return route.continue();
    if (ids.length === 1) await route.fetch();
    await route.abort();
  });
  await page.locator(".ov-h .nt-ib").click();
  await page.locator(".gl-pick-row", { hasText: w.papers }).first().click();
  await page.keyboard.press("Escape");
  await becomes(async () => ids.length >= 3, true);
  const items = [{ kind: "page", page: inFolder(w.papers) }];
  const hasPage = async () => (await world.items()).hand.some((one) => one.page === items[0].page);
  assert.equal(await hasPage(), true);
  await op("goal.list_take", { id: goal, list: "hand", items });
  assert.equal(await hasPage(), false);
  lost = false;
  const replay = page.waitForResponse((r) => r.url().endsWith("/api/ops/goal.list_add"));
  await page.reload();
  assert.equal((await (await replay).json()).replayed, true);
  assert.equal(new Set(ids).size, 1);
  await becomes(hand, [w.derive, w.outside, w.links[0]]);
  assert.equal(await hasPage(), false);
  assert.deepEqual(world.broke, []);
});

test("Words that could not be saved (en, 1280px): their page deleted elsewhere, Look opens it in its goal with the words in it, to be kept as a new page", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, w, op, inFolder } = world;
  await world.go();
  await world.press(w.papers);
  await world.shows([`${w.papers}:use`]);
  let down = true;
  await page.route("**/api/notes/save", (route) => (down ? route.abort() : route.fallback()));
  await page.locator(".dk-sheet .ProseMirror").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" and these words");
  await op("note.delete", { id: inFolder(w.papers) });
  await page.evaluate(() => { location.hash = "p=goal.home"; });
  await page.locator(".tell", { hasText: w.papers }).waitFor();
  down = false;
  await page.locator(".tell").getByRole("button", { name: "Look" }).first().click();
  await world.shows([`${w.papers}:use`]);
  await page.locator(".dk-sheet .ProseMirror", { hasText: "and these words" }).waitFor();
  await page.locator(".nt-banner").getByRole("button", { name: "Save mine as a new page" }).click();
  const mine = inFolder(`${w.papers} (mine)`);
  await world.becomes(() => world.there(mine) && world.file(mine).includes("and these words"), true, "the words are in a page again");
  assert.deepEqual(world.broke, []);
});

test("Renamed (en, 1280px): the two of Last time are still offered after the goal, and one of them elsewhere, got another name", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, w, op, goal } = world;
  await world.go();
  await world.press(w.papers);
  await world.shows([`${w.papers}:use`]);
  await page.locator(".dk-beside").click();
  await page.locator(".gl-pick-row", { hasText: w.symbols }).first().click();
  await world.shows([w.papers, `${w.symbols}:use`]);
  await world.press(w.overview);
  await world.picture("Last time").waitFor();
  await op("goal.update", { id: goal, name: "Renamed goal" });
  await world.becomes(world.top, ["Renamed goal"]);
  await op("note.move", { id: `Goals/Renamed goal/${w.symbols}`, title: "Signs" });
  await world.row("Signs").waitFor();
  await world.picture("Last time").locator(".ov-card-main").click();
  await world.shows([`${w.papers}:use`, "Signs"]);
  // Renamed while it is not open: the same.
  await world.press(w.overview);
  await world.picture("Last time").waitFor();
  await page.evaluate(() => { location.hash = "p=note.list"; });
  await page.locator(".ov-in").waitFor({ state: "detached" });
  await op("goal.update", { id: goal, name: "Named again" });
  await world.go();
  await world.picture("Last time").locator(".ov-card-main").click();
  await world.shows([`${w.papers}:use`, "Signs"]);
  assert.deepEqual(world.broke, []);
});

test("Kept, though blank (en, 1280px): a new page in a workbench is there after it is left; a workbench with nothing left on it says so", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1280 }), { page, w, op, inFolder } = world;
  await world.go();
  await world.press(w.papers);
  await world.shows([`${w.papers}:use`]);
  await page.locator(".dk-beside").click();
  await page.locator(".gl-pick-row", { hasText: "New page" }).first().click();
  await world.shows([w.papers, `${w.untitled}:use`]);
  await page.locator(".gl-top-keep").click();
  await world.named("My table");
  await world.becomes(async () => (await world.benches()).some((one) => one.name === "My table"), true);
  await world.press(w.overview);
  await world.picture("My table").locator(".ov-card-main").click();
  await world.shows([`${w.papers}:use`, w.untitled]);
  assert.equal(world.there(inFolder(w.untitled)), true);

  await world.press(w.overview);
  for (const one of [w.loss, w.symbols]) await op("note.delete", { id: inFolder(one) });
  await world.row(w.symbols).waitFor({ state: "detached" });
  await world.picture(w.benches.second).locator(".ov-card-main").click();
  await page.locator(".tell", { hasText: "What was on it is gone" }).waitFor();
  assert.deepEqual(await world.middle(), []);
  assert.deepEqual(world.broke, []);
});

for (const [locale, width] of [["en", 1280], ["zh", 1100]]) {
  test(`A page with a # in its name (${locale}, ${width}px): it opens, in its goal and among the notes, not the page its name begins with`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width }), { page, inFolder } = world;
    world.drop(inFolder("C"), "About C\n");
    world.drop(inFolder("C# notes"), "About C sharp\n\n- [ ] Read chapter two\n");
    world.drop("F", "About F\n");
    world.drop("F# notes", "About F sharp\n");
    await world.go();
    await world.press("C# notes");
    await world.shows(["C# notes:use"]);
    await page.locator(".dk-sheet .ProseMirror", { hasText: "About C sharp" }).waitFor();
    // Opened by its address alone, and by one that names a to-do on it.
    const item = await world.item();
    await page.goto("about:blank");
    await world.go(item);
    await world.shows(["C# notes:use"]);
    await page.goto("about:blank");
    await world.go(`${item}#0123456789abcdef:0`);
    await world.shows(["C# notes:use"]);
    await page.goto("about:blank");
    await page.goto(`${world.base}/#p=note.list&item=${encodeURIComponent("F# notes")}`);
    await page.locator(".ProseMirror", { hasText: "About F sharp" }).waitFor();
    assert.equal(await page.locator(".nt-title").first().inputValue(), "F# notes");
    assert.deepEqual(world.broke, []);
  });
}
