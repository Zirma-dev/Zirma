/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/todo-bar-narrow.e2e.mjs
 * The todo page in a narrow column (a desk window with Zirma's panel open), in English and Chinese: the controls of
 * the bar over the page (the three views, the sources, a new todo, the areas) never lie over each other in any view,
 * the page does not scroll sideways, and a row of the week keeps room for its title. Screenshots go to SHOTS when set. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const shots = process.env.SHOTS?.replace(/\/$/, "");
const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** How many pairs of the bar's controls overlap, how many reach past the bar, and whether the page scrolls sideways. */
const barFaults = () => {
  const bar = document.querySelector(".todo-bar");
  const edge = bar.getBoundingClientRect().right;
  const boxes = [...bar.querySelectorAll(".chips .chip, .todo-views, .todo-sources > .chip, .todo-bar > button")]
    .map((control) => control.getBoundingClientRect()).filter((box) => box.width > 0);
  let over = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) over++;
  }
  return { controls: boxes.length, over, past: boxes.filter((box) => box.right > edge + 1).length, sideways: document.documentElement.scrollWidth > innerWidth };
};

for (const locale of ["en", "zh"]) {
  test(`the todo bar in a narrow column (${locale})`, async (t) => {
    const { serve } = throwawayWorld(t, "todo-bar-narrow");
    const { base, home, op } = await serve({ modules: [todoModule] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    for (const area of ["work", "life", "learn", "travel", "health", "money", "people", ""]) await op("todo.add", { title: `One for ${area || "no area"}`, due: today(), ...(area ? { area } : {}) });
    const browser = await chrome(t);
    for (const width of [740, 880, 1100]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      page.setDefaultTimeout(8000);
      // The bar is fullest with its third view, which is there once a todo repeats weekly. Such a todo comes from a
      // calendar; here one is added to what the page is told, so no calendar is needed.
      await page.route("**/api/state*", async (route) => {
        const response = await route.fetch();
        const state = await response.json();
        const todos = state.modules?.todo?.todos;
        if (todos) todos.push({ ...todos[0], id: "weekly", title: "Every Monday", at: "09:30", source: { kind: "calendar", ref: "calendar:sample:repeat:weekly", label: "Calendar", repeat: { days: [1], at: "09:30" } } });
        await route.fulfill({ response, json: state });
      });
      await page.goto(base + "/#p=todo.list");
      await page.locator(".todo-byday li.todo").first().waitFor();
      await page.keyboard.press("ControlOrMeta+.");
      await page.waitForFunction(() => document.querySelector("main.page").getBoundingClientRect().width < 520);
      for (const view of [0, 1, 2]) {
        await page.locator(".todo-views button").nth(view).click();
        await page.locator([".todo-byday li.todo", ".todo-tile", ".week-row"][view]).first().waitFor();
        const faults = await page.evaluate(barFaults);
        if (shots) await page.screenshot({ path: `${shots}/todo-bar-narrow-${locale}-${width}-${view}.png` });
        assert.equal(await page.locator(".todo-views button").count(), 3, "the bar has its three views");
        assert.ok(faults.controls >= 12, `the bar's controls are all there: ${faults.controls}`);
        assert.deepEqual({ over: faults.over, past: faults.past, sideways: faults.sideways }, { over: 0, past: 0, sideways: false }, `${locale}, a ${width}px window, view ${view}`);
        if (view === 2) {
          // The week: a row keeps the column's width for its title, and does not say its day and hour a second time.
          const row = await page.evaluate(() => { const one = document.querySelector(".week-row"); return { title: one.querySelector(".week-title").getBoundingClientRect().width, column: document.querySelector("main.page").getBoundingClientRect().width, due: [...document.querySelectorAll(".week-row .due")].filter((due) => due.getBoundingClientRect().width > 0).length }; });
          assert.equal(row.due, 0, "a narrow week leaves out the day and hour at a row's end");
          assert.ok(row.title > row.column / 3, `a title has room: ${row.title} of ${row.column}`);
        }
      }
      await page.close();
    }
  });
}
