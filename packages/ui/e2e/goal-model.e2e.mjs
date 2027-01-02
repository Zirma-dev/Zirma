/** What a goal's conversations run on (docs/design/talk-views.md §2.1 5), in a browser: under a conversation the ask bar
 * has its model, thinking and speed, and under a page or the overview it has not. Picked before the first question, in a
 * new one and in a main thread nothing was said in, that question runs on it, and the next new one starts from the default
 * again. Changed in one that goes on, its next turn and an answer written again run on the new one. In Chinese and English,
 * alone in the middle and beside a page; nothing overlaps. Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite
 * build. */
import assert from "node:assert/strict";
import test from "node:test";
import { goalWorld } from "./goalWorld.mjs";

const SAID = {
  zh: { chats: "对话", add: "新对话", again: "重新生成", thinking: "思考强度", hard: "多想", words: ["先聊一句", "换一个再答", "又开一段", "主线第一句", "这一页呢？"] },
  en: { chats: "Chats", add: "New conversation", again: "Regenerate", thinking: "Thinking", hard: "Think hard", words: ["A first word", "Now with another", "One more talk", "First in the main thread", "And this page?"] },
};
const FLASH = "deepseek/flash", GPT = "openai/gpt-5.4";

for (const [locale, width, colorScheme] of [["zh", 1360, "light"], ["en", 820, "dark"]]) {
  test(`a goal's conversations say what they run on, and change it (${locale}, ${width}px, ${colorScheme})`, async (t) => {
    const world = await goalWorld(t, { locale, width, colorScheme, shots: "goal-model" });
    const { page, w, asked, press, tidy, shot, becomes } = world, said = SAID[locale];
    const bar = page.locator("main.page .ask textarea"), chip = page.locator("main.page .ask .talk-tuning"), model = chip.locator(".model-picker");
    const shows = (name) => becomes(async () => (await model.count()) && (await model.locator(".choice-short").textContent()), name, `the bar says ${name}`);
    const pick = async (name) => { await model.click(); await page.getByRole("option", { name: new RegExp(`^${name} ·`) }).click(); await shows(name); };
    const ask = async (words, n) => { await bar.fill(words); await bar.press("Enter"); return world.question(n); };
    const begin = async () => { await world.side(); await page.locator(`.gl-group[aria-label="${said.chats}"] .gl-group-h`).getByRole("button", { name: said.add }).click(); await page.locator(".dk-talk-blank").waitFor(); await world.folded(); };

    await world.go();
    await page.locator(".ov").first().waitFor();
    assert.equal(await chip.count(), 0, "the overview is not a conversation");

    // A new one: picked before its first question, which runs on it.
    await begin();
    await shows("DeepSeek Flash");
    await pick("GPT-5.4");
    await chip.locator(".session-tuning").click();
    await chip.getByRole("combobox", { name: new RegExp(`^${said.thinking}`) }).click();
    await page.getByRole("option", { name: said.hard, exact: true }).click();
    await tidy("with thinking and speed open");
    await shot("1-new");
    await page.keyboard.press("Escape");
    const first = await ask(said.words[0], 1);
    assert.deepEqual([first.model, first.thinking], [GPT, "high"]);
    await shows("GPT-5.4");

    // Changed while it goes on: the answer written again, and the next turn, run on the new one.
    await pick("DeepSeek Flash");
    await page.locator(".dk-talk .turn").last().getByRole("button", { name: said.again }).click();
    const again = await world.question(2);
    assert.deepEqual([again.goal, again.model, again.thread], [said.words[0], FLASH, first.thread]);
    await page.locator(".dk-talk .turn .reply-text").last().waitFor();
    const next = await ask(said.words[1], 3);
    assert.deepEqual([next.model, next.thread], [FLASH, first.thread]);
    await tidy("one that goes on");

    // Another new one starts from the default, not from what was picked for the one before.
    await pick("GPT-5.4");
    await begin();
    await shows("DeepSeek Flash");
    const other = await ask(said.words[2], 4);
    assert.equal(other.model, undefined, "nothing picked: the default");

    // A main thread nothing was said in yet, too.
    await world.side();
    await press(w.main);
    await world.folded();
    await shows("DeepSeek Flash");
    await pick("GPT-5.4");
    const main = await ask(said.words[3], 5);
    assert.equal(main.model, GPT);
    await shows("GPT-5.4");

    // Under a page the bar asks about the page; its conversation, put out beside it, has its own.
    await world.side();
    await press(w.loss);
    await world.folded();
    await world.sheet(w.loss).waitFor();
    await becomes(() => chip.count(), 0, "a page is not a conversation");
    assert.equal((await ask(said.words[4], 6)).model, undefined);
    await page.locator(".dk-sheet.dk-talk[data-use]").waitFor();
    await shows("DeepSeek Flash");
    await tidy("beside a page");
    await shot("2-beside");
    assert.equal(asked.length, 6);
    assert.deepEqual(world.broke, []);
  });
}
