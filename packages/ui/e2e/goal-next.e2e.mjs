/** The to-do in progress while one works in a goal (docs/design/desk.md §17.2): in the top bar over whatever is open, a page
 * alone, two side by side, the main thread, and not on the overview, which has the whole list. The user marks it, from the
 * list the top bar opens or on the overview; until then the bar only says "Next". Its circle ticks it, which can be taken
 * back; nothing takes its place by itself. The list has all of the goal's to-dos, ticked and added there, is shut by Esc, a
 * press elsewhere or one being marked. Pressed while a page is written, the cursor stays there. And a page alone, the
 * overview and the main thread begin at the same left edge, as the bar under them does.
 * In Chinese and English, light and dark, wide and narrow; no words overlap.
 * A real home node on a throwaway world (goalWorld.mjs). Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite
 * build. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalWorld } from "./goalWorld.mjs";

const SAID = {
  zh: { next: "接下来", doing: "进行中", add: "问一下作业的格式", typed: "写到一半" },
  en: { next: "Next", doing: "In progress", add: "Ask about the format", typed: "half a line" },
};

for (const [locale, colorScheme] of [["zh", "light"], ["en", "dark"]]) {
  test(`In the top bar (${locale}, 1440px, ${colorScheme}): marked, changed, ticked and taken back while a page is written`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width: 1440, colorScheme, shots: "next" });
    const { page, w, becomes, press } = world, said = SAID[locale], list = page.locator(".gl-next"), open = page.locator(".gl-now-open");
    const todos = async () => (await (await fetch(`${world.base}/api/state`)).json()).modules.todo.todos;
    const doing = async () => (await todos()).filter((one) => one.status === "doing").map((one) => one.title), done = async (title) => (await todos()).find((one) => one.title === title).done;
    const shut = () => list.waitFor({ state: "detached" });
    await world.go();
    await page.locator(".ov-todo").first().waitFor();
    assert.equal(await open.count(), 0);

    // Nothing is in progress until the user says so.
    await press(w.derive);
    await world.shows([`${w.derive}:use`]);
    await becomes(world.now, [said.next]);
    assert.equal(await page.locator(".gl-now .ov-tick").count(), 0);
    await world.tidy("a page, and nothing in progress");

    // Half way through a line, the list is opened: all of the to-dos. Esc gives the cursor back to the line.
    const editor = page.locator(".dk-sheet .ProseMirror");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(said.typed);
    await open.click();
    await list.waitFor();
    await becomes(world.todos, w.todos);
    await world.tidy("the list");
    await world.shot("1-list");
    await page.keyboard.press("Escape");
    await shut();
    await page.keyboard.type("12");
    await becomes(async () => (await editor.textContent()).includes(`${said.typed}12`), true, "typed on, where it was");
    assert.equal(await open.getAttribute("aria-expanded"), "false");

    // One marked: the list shuts, the bar says it, and the words go on.
    await open.click();
    await world.mark(w.todos[3]);
    await shut();
    await becomes(world.now, [w.todos[3]]);
    await becomes(doing, [w.todos[3]]);
    await page.keyboard.type("34");
    await becomes(async () => (await editor.textContent()).includes(`${said.typed}1234`), true, "typed on after marking");
    await world.tidy("one in progress");
    await world.shot("2-doing");
    // Another takes its place; the same again, and none is; then the first once more.
    await open.click();
    await becomes(async () => (await world.todos())[0], w.todos[3], "the one in progress stands first");
    assert.deepEqual(await page.locator(".ov-doing").allTextContents(), [said.doing]);
    await world.mark(w.todos[0]);
    await becomes(world.now, [w.todos[0]]);
    await becomes(doing, [w.todos[0]]);
    await open.click();
    await world.mark(w.todos[0]);
    await becomes(world.now, [said.next]);
    await becomes(doing, []);
    await open.click();
    await world.mark(w.todos[3]);
    await becomes(world.now, [w.todos[3]]);

    // Ticked in the bar: done on the list of to-dos, nothing takes its place, and the cursor has not moved. Taken back, it is
    // in progress again.
    await page.locator(".gl-now .ov-tick").click();
    await page.keyboard.type("56");
    await becomes(async () => (await editor.textContent()).includes(`${said.typed}123456`), true, "typed on after ticking");
    await becomes(world.now, [said.next]);
    assert.deepEqual([await done(w.todos[3]), await doing()], [true, []]);
    await world.told(w.todos[3], true);
    await becomes(world.now, [w.todos[3]]);
    await becomes(doing, [w.todos[3]]);

    // In the list, one ticked and one added leave it open; a press elsewhere shuts it.
    await open.click();
    await world.tick(w.todos[1]);
    await becomes(async () => (await world.todos()).includes(w.todos[1]), false);
    await list.locator("input").fill(said.add);
    await page.keyboard.press("Enter");
    await becomes(async () => (await world.todos()).at(-1), said.add);
    await world.tidy("one ticked, one added");
    await page.mouse.click(900, 700);
    await shut();
    assert.equal(await done(w.todos[1]), true);

    // Over the main thread and over two side by side as well; on the overview the list itself has it.
    await press(w.main);
    await page.locator(".dk-talk").waitFor();
    assert.deepEqual(await world.now(), [w.todos[3]]);
    await press(w.overview);
    await page.locator(".ov-doing").waitFor();
    assert.deepEqual([(await world.todos())[0], await open.count()], [w.todos[3], 0]);
    await world.picture(w.benches.second).locator(".ov-card-main").click();
    await world.shows([`${w.loss}:use`, w.symbols]);
    assert.deepEqual([await world.now(), await world.top()], [[w.todos[3]], [w.name, w.benches.second]]);
    await world.tidy("two side by side");
    await world.shot("3-two");
    assert.deepEqual(world.broke, []);
  });

  test(`In a narrow window (${locale}, 760px, ${colorScheme}): every name in the top bar is cut short before one is pushed out`, { concurrency: true }, async (t) => {
    const world = await goalWorld(t, { locale, width: 760, colorScheme, shots: "next" });
    const { page, w, goal, op } = world, list = page.locator(".gl-next");
    const long = `${w.todos[0]} ${w.todos[1]} ${w.todos[2]}`, { id } = await op("todo.add", { title: long });
    await op("goal.attach", { id: goal, part: `todo:${id}` });
    await op("goal.todo_mark", { id: goal, todo: id, doing: true });
    for (const item of [`${goal}/p/${w.derive}`, `${goal}/d/first`]) {
      await world.go(item);
      await world.becomes(world.now, [long]);
      const [bar, line] = [await page.locator(".gl-top").boundingBox(), await page.locator(".gl-now").boundingBox()];
      assert.ok(line.width >= 96 && line.x + line.width <= bar.x + bar.width + 1, `${line.width} wide, to ${line.x + line.width} in ${bar.x + bar.width}`);
      await world.tidy("the top bar, narrow");
    }
    await page.locator(".gl-now-open").click();
    await list.waitFor();
    await world.tidy("the list, narrow");
    await world.shot("4-narrow");
    assert.deepEqual(world.broke, []);
  });
}

test("The same left edge (en, 1440px and 1900px): the overview, the main thread and a page alone, and the bar under each", { concurrency: true }, async (t) => {
  const world = await goalWorld(t, { locale: "en", width: 1440, height: 900, shots: "next" }), { page, w, press } = world;
  const left = async (selector) => Math.round((await page.locator(selector).first().boundingBox()).x);
  const near = (all, message) => assert.ok(Math.max(...all) - Math.min(...all) <= 1, `${message}: ${all.join(", ")}`);
  await world.go();
  for (const width of [1440, 1900]) {
    await page.setViewportSize({ width, height: 900 });
    await press(w.overview);
    await page.locator(".ov-card").first().waitFor();
    const over = [await left(".ov-face"), await left(".page > .ask")];
    await press(w.main);
    await page.locator(".dk-talk .ask").waitFor();
    const talk = [await left(".dk-ask .ask")];
    await press(w.week);
    await page.locator(".dk-sheet .nt-title").waitFor();
    const note = [await left(".dk-sheet .nt-text"), await left(".dk-ask .ask")];
    near([...over, ...talk, ...note], `at ${width}`);
  }
  // Two side by side keep the notes' own column.
  await press(w.overview);
  await world.picture(w.benches.second).locator(".ov-card-main").click();
  await page.locator(".dk-sheet").nth(1).waitFor();
  const sheet = await left(".dk-sheet");
  assert.equal(await left(".dk-sheet .nt-text") - sheet, 56);
  assert.deepEqual(world.broke, []);
});
