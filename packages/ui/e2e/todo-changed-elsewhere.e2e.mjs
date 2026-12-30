/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/todo-changed-elsewhere.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). A todo that changes elsewhere (Zirma
 * reading the line it was typed as, another device) while the user is at it, in English on a desktop and Chinese on a
 * phone:
 * - A title being typed on its card is not taken away by the todo's new one, and is saved over it. Refused because the
 *   todo changed in that very moment, the words stay in the field, to be saved again. A title begun and left as it was
 *   shows the todo's new one, and writes nothing.
 * - A day said in the line under the page does not go over a day this window has not heard of yet; said again once it
 *   has, it goes in. "Done" goes the same way. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { localDate, updateSettings } from "@zirma/core";
import { listTodos, todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const day = (offset) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDate(date); };
const WORDS = {
  en: { todo: "Call the bank", typed: "Call the bank about a transfer", read: "Call the bank after lunch", again: "Call the bank tonight", last: "Call the bank on Friday", say: "Say it…", tomorrow: "Tomorrow", done: "Done" },
  zh: { todo: "给银行打电话", typed: "给银行打电话问转账", read: "午饭后给银行打电话", again: "晚上给银行打电话", last: "周五给银行打电话", say: "说一句…", tomorrow: "明天", done: "做完了" },
};

for (const [locale, width] of [["en", 1180], ["zh", 390]]) {
  test(`a todo changed elsewhere takes no words away and is not written over (${locale}, ${width}px)`, async (t) => {
    const words = WORDS[locale];
    const browser = await chrome(t);
    const { serve } = throwawayWorld(t, "todo-elsewhere");
    const { home, base, op } = await serve({ modules: [todoModule] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const { id } = await op("todo.add", { title: words.todo, due: day(0) });
    const kept = () => listTodos(home.world, { includeArchived: true, includeDone: true }).find((todo) => todo.id === id);
    const elsewhere = (patch) => op("todo.update", { id, patch });

    const page = await browser.newPage({ viewport: { width, height: 900 }, ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shoot = (name) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, `todo-elsewhere-${name}-${locale}-${width}.png`) }) : undefined);
    const answered = (name) => page.waitForResponse(`**/api/ops/${name}`).then((response) => response.status());
    /** The next change of this kind this window sends arrives just after `patch` was made elsewhere. */
    const overtake = (name, patch) => page.route(`**/api/ops/${name}`, async (route) => { await elsewhere(patch); await route.continue(); }, { times: 1 });

    /** What the list says now, and the wait until it says something else: this window has heard of the todo's new day. */
    const list = page.locator(".todo-byday");
    const listChanged = (was) => page.waitForFunction((before) => document.querySelector(".todo-byday")?.textContent !== before, was);

    await page.goto(`${base}/#p=todo.list`);
    const open = () => page.locator(".todo-byday li.todo .todo-title").first().click();
    await open();
    const card = page.locator(".todo-card"), field = card.locator(".todo-card-title");
    const heard = (title) => page.waitForFunction((want) => document.querySelector(".todo-card")?.getAttribute("aria-label") === want, title);

    // Zirma's reading of it arrives in the middle of the typing.
    await field.fill(words.typed);
    await elsewhere({ title: words.read });
    await heard(words.read);
    assert.equal(await field.inputValue(), words.typed, "what is being typed stays");
    await shoot("typing");
    let status = answered("todo.update");
    await field.press("Enter");
    assert.equal(await status, 200);
    await heard(words.typed);
    assert.deepEqual([kept().title, await field.inputValue()], [words.typed, words.typed], "and is what the todo is called");

    // Saved, the field follows the todo again.
    await elsewhere({ title: words.again });
    await page.waitForFunction((want) => document.querySelector(".todo-card-title")?.value === want, words.again);

    // Begun and left as it was: nothing of the user's to save over the new title.
    let sent = 0;
    page.on("request", (request) => { if (request.url().includes("/api/ops/todo.update")) sent++; });
    await field.fill(`${words.again}!`);
    await field.fill(words.again);
    await elsewhere({ title: words.read });
    await heard(words.read);
    await field.press("Enter");
    await page.waitForFunction((want) => document.querySelector(".todo-card-title")?.value === want, words.read);
    assert.deepEqual([sent, kept().title], [0, words.read]);

    // Renamed as the words were on their way: refused, still in the field, and saved the next time.
    await field.fill(words.last);
    await overtake("todo.update", { title: words.again });
    status = answered("todo.update");
    await field.press("Enter");
    assert.equal(await status, 409);
    await heard(words.again);
    assert.deepEqual([kept().title, await field.inputValue()], [words.again, words.last]);
    status = answered("todo.update");
    await field.click();
    await field.press("Enter");
    assert.equal(await status, 200);
    await heard(words.last);
    assert.equal(kept().title, words.last);

    // The line: another device moved the deadline a moment before "tomorrow" arrived.
    await card.getByRole("button", { name: words.say }).click();
    const chip = (name) => page.locator(".ask-chips").getByRole("button", { name, exact: true });
    let was = await list.textContent();
    await overtake("todo.update", { due: day(4) });
    status = answered("todo.update");
    await chip(words.tomorrow).click();
    assert.equal(await status, 409);
    await page.locator(".ask-error").waitFor();
    assert.equal(kept().due, day(4), "the newer day stands");
    await shoot("refused");
    // The user sees that day now, and still wants tomorrow.
    await listChanged(was);
    status = answered("todo.update");
    await chip(words.tomorrow).click();
    assert.equal(await status, 200, "said again, it goes in");
    assert.equal(kept().due, day(1));

    // "Done" too.
    await page.locator(".ask-chips").waitFor({ state: "detached" });
    await open();
    await card.getByRole("button", { name: words.say }).click();
    was = await list.textContent();
    await overtake("todo.complete", { due: day(3) });
    status = answered("todo.complete");
    await chip(words.done).click();
    assert.equal(await status, 409);
    assert.equal(kept().done, false);
    await listChanged(was);
    status = answered("todo.complete");
    await chip(words.done).click();
    assert.equal(await status, 200);
    assert.equal(kept().done, true);
    assert.deepEqual(errors, []);
  });
}
