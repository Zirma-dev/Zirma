/** "Chats" in the side of an open goal (docs/design/desk.md §17.1, §17.3), in a browser: a group under its notes and its
 * links, which folds as they do. ＋ begins a conversation at once, with the cursor in the bar; it is one of its own, asked
 * about the goal and not on its overview, so the main thread stays the one it was, in the side and for the home node,
 * whatever is said in the others and after a reload. Each is listed by its first question, the latest first, one asked about
 * a page among them; from a row's ··· it goes beside what is out, gets another name, or is archived and brought back. All
 * of them are listed, and scrolled to where there is no room. In Chinese and English, light and dark, wide and with the
 * side folded into a drawer; nothing overlaps. A stand-in answers for the model. Run with Chrome installed and
 * ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import test from "node:test";
import { goalWorld } from "./goalWorld.mjs";

const SAID = {
  zh: {
    chats: "对话", add: "新对话", blank: "另开的一段，聊什么都行，不进主线。", hint: "想聊什么…", tell: "跟主线说…", more: "接着说…", whole: "先从哪里开始？", first: "把这封英文邮件改得客气一点", second: "晚饭做什么？", page: "这一页哪里不对？",
    on: "再短一点", again: "那之后呢？", rename: "改名", name: "对话名称", called: "给老师的邮件", archive: "归档", undo: "撤销", beside: "放在旁边", nth: (n) => `第 ${n} 个问题`,
  },
  en: {
    chats: "Chats", add: "New conversation", blank: "A conversation of its own, about anything. It stays out of the main thread.", hint: "Say anything…", tell: "Tell the main thread…", more: "Go on…", whole: "Where do I begin?",
    first: "Make this letter a little kinder", second: "What is for dinner?", page: "What is wrong on this page?", on: "Shorter", again: "And after that?", rename: "Rename", name: "Conversation name", called: "Letter to the teacher",
    archive: "Archive", undo: "Undo", beside: "Put beside", nth: (n) => `Question ${n}`,
  },
};

for (const [locale, width, colorScheme] of [["zh", 1360, "light"], ["en", 1360, "dark"], ["zh", 820, "light"], ["en", 820, "light"]]) {
  test(`a goal's conversations are a group of its side, each one of its own, and the main thread stays the same one (${locale}, ${width}px, ${colorScheme})`, async (t) => {
    const world = await goalWorld(t, { locale, width, colorScheme, shots: "goal-chats" });
    const { page, w, goal, press, group, shows, becomes, lit, choose, tidy, shot } = world, said = SAID[locale];
    const bar = page.locator("main.page .ask textarea"), chats = () => group(said.chats), names = async () => (await chats()).map((one) => one.replace(/:(current|lit)$/, ""));
    const head = page.locator(`.gl-group[aria-label="${said.chats}"] .gl-group-h`);
    // Where the side is a drawer, the button that opens it is in the head of the one on the left, which a press there brings into use.
    const wide = width > 1000;
    const typed = () => becomes(() => bar.evaluate((field) => field === document.activeElement), true, "the cursor is in the bar");
    const thread = async () => (await (await fetch(`${world.base}/api/queries/goal.detail`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: { id: goal } }) })).json()).result.thread;
    const ask = async (words, n) => { await bar.fill(words); await bar.press("Enter"); return world.question(n); };
    const add = async () => { await world.side(); await head.getByRole("button", { name: said.add }).click(); await page.locator(".dk-talk-blank").waitFor(); await world.folded(); };
    await world.go();
    await page.locator(".ov").first().waitFor();
    assert.equal(await bar.getAttribute("placeholder"), said.tell);
    const main = await ask(said.whole, 1);
    assert.equal(main.context.open.id, world.inFolder(w.overviewPage), "asked on its overview: the main thread");
    await shows([`${w.main}:use`]);
    await becomes(thread, main.thread);
    await world.side();
    assert.deepEqual(await page.locator(".gl-group-name").allTextContents(), [w.notes, w.linksIn, said.chats], "under its notes and its links");
    assert.deepEqual(await chats(), [], "nothing in it yet, and nothing to fold");
    assert.equal(await head.locator("[aria-expanded]").count(), 0);

    // ＋: another conversation, at once.
    await add();
    assert.equal(await page.locator(".dk-talk-blank").textContent(), said.blank);
    await becomes(async () => [await world.item(), await bar.getAttribute("placeholder"), await world.middle()], [`${goal}/t/new`, said.hint, [`${said.add}:use`]]);
    await typed();
    await world.side();
    assert.deepEqual(await chats(), [`${said.add}:current`]);
    await tidy("a new one");
    await shot("1-new");
    await press(said.add);
    await world.folded();
    const first = await ask(said.first, 2);
    assert.notEqual(first.thread, main.thread);
    assert.equal(first.context.open.id, `${world.folder}/Goal`, "about the goal, not on its overview");
    await shows([`${said.first}:use`]);
    assert.equal(await world.item(), `${goal}/t/${first.thread}`);
    await typed();
    await world.side();
    await becomes(chats, [`${said.first}:current`]);
    // And another, from its own head.
    await press(said.first);
    await world.folded();
    await page.locator(".dk-talk .talk-head").getByRole("button", { name: said.add }).click();
    await page.locator(".dk-talk-blank").waitFor();
    const second = await ask(said.second, 3);
    assert.equal(new Set([main, first, second].map((one) => one.thread)).size, 3);
    await world.side();
    await becomes(chats, [`${said.second}:current`, said.first], "the latest first");
    await tidy("two of them");
    await shot("2-two");
    // One gone back to goes on, and comes first; the main thread is the one it was.
    await press(said.first);
    await world.folded();
    await shows([`${said.first}:use`]);
    assert.equal(await bar.getAttribute("placeholder"), said.more);
    assert.equal((await ask(said.on, 4)).thread, first.thread);
    await world.side();
    await becomes(names, [said.first, said.second]);
    assert.equal(await thread(), main.thread);
    await press(w.main);
    await world.folded();
    await shows([`${w.main}:use`]);
    assert.equal((await ask(said.again, 5)).thread, main.thread);

    // Folded, only its name says that one of them is out; and it stays folded.
    await world.side();
    await press(said.second);
    await world.side();
    await head.locator("[aria-expanded]").click();
    assert.deepEqual([await chats(), await head.getAttribute("data-lit")], [[], "true"]);
    await page.reload();
    await shows([`${said.second}:use`]);
    await world.side();
    assert.equal(await head.locator("[aria-expanded]").getAttribute("aria-expanded"), "false");
    await head.locator("[aria-expanded]").click();
    await becomes(names, [said.first, said.second]);

    // One asked about a page is among them, beside that page.
    await press(w.loss);
    await world.folded();
    await world.sheet(w.loss).waitFor();
    const about = await ask(said.page, 6);
    assert.equal(about.context.open.id, world.inFolder(w.loss));
    await page.locator(".dk-sheet.dk-talk[data-use]").waitFor();
    await world.side();
    await becomes(names, [said.page, said.first, said.second]);
    assert.deepEqual((await chats())[0], `${said.page}:${wide ? "current" : "lit"}`);
    await tidy("beside a page");
    await shot("3-page");

    // Its ···: beside what is out, another name, archived and back.
    await press(w.main);
    await world.side();
    await world.menu(world.row(said.first));
    assert.deepEqual(await page.locator("[role=menuitem]").allTextContents(), [said.beside, said.rename, said.archive]);
    await tidy("its menu");
    await shot("4-menu");
    await choose(said.beside);
    await becomes(async () => (await world.middle()).length, 2);
    await world.side();
    assert.deepEqual((await lit()).toSorted(), (wide ? [`${said.first}:current`, `${w.main}:lit`] : [`${said.first}:lit`, `${w.main}:current`]).toSorted());
    await world.menu(world.row(said.first));
    await choose(said.rename);
    const field = page.getByRole("textbox", { name: said.name });
    assert.equal(await field.inputValue(), said.first);
    await field.fill(said.called);
    await field.press("Enter");
    await becomes(names, [said.page, said.called, said.second]);
    await world.menu(world.row(said.called));
    await choose(said.archive);
    await becomes(names, [said.page, said.second]);
    await shows([`${w.main}:use`], "it leaves the middle");
    await page.getByRole("button", { name: said.undo }).click();
    await becomes(names, [said.called, said.page, said.second], "brought back a moment ago, it is the latest");

    // Many: all of them, the latest first. There is room for some, and the others are scrolled to.
    for (let n = 7; n <= 20; n++) { await add(); await ask(said.nth(n), n); await page.locator(".conversation").getByText(said.nth(n)).first().waitFor(); }
    await world.side();
    await becomes(names, [...Array.from({ length: 14 }, (_, n) => said.nth(20 - n)), said.called, said.page, said.second]);
    const kids = page.locator(`.gl-group[aria-label="${said.chats}"] .gl-kids`);
    await becomes(() => kids.getAttribute("data-more"), "end");
    await tidy("many of them");
    await shot("5-many");
    await kids.evaluate((box) => { box.scrollTop = box.scrollHeight; });
    await becomes(() => kids.getAttribute("data-more"), "start");
    await page.reload();
    await page.locator(".dk-sheet.dk-talk").waitFor();
    assert.equal(await thread(), main.thread, "the main thread is still the first");
    assert.deepEqual(world.broke, []);
  });
}
