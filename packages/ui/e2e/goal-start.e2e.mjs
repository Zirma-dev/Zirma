/** How a goal begins (docs/design/desk.md §17.3). A new one asks only its name and opens on its main thread, where a line
 * the page wrote asks what it is for and the bar has the cursor; something dragged there is taken in and nothing opens.
 * What the user says goes to the top of the overview as they wrote it, and can be taken back from under the turn; said at
 * length, a short line does, with their words folded under it, and another line waits there for their yes; under
 * it also what Zirma found in their notes and links, each taken with its ＋; a to-do told outright, and a list to choose
 * from, whose rest goes on the list and comes off it again; and a line for what an automation came back with, with a dot
 * in the side while it is not seen. With no model that answers, the same words go up by hand and what has them in it is
 * listed. In Chinese and English, wide and narrow; nothing overlaps. A real home node on a throwaway world; a stand-in
 * answers for the model with the real tools. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createAutomation, updateSettings } from "@zirma/core";
import { createGoalsModule } from "@zirma/module-goals";
import { createLinksModule, listClips } from "@zirma/module-links";
import { createNotesModule } from "@zirma/module-notes";
import { addTodo, deleteTodo, listTodos, todoModule, updateTodo } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";
import { untidy } from "./goalWorld.mjs";

const WORDS = {
  zh: {
    name: "学机器学习", first: "「学机器学习」是为了什么？一句话就行。", drop: "手里已经有的，直接拖进来。", keep: "收进「学机器学习」", say: "能自己推一遍，再从零写出来！", kept: "能自己推一遍，再从零写出来！", reply: "找到两样。",
    derive: "反向传播的推导", other: "买菜", link: "机器学习入门课", worded: "写到总览最上面了", undo: "撤回", takeBack: "撤销", changed: "这件事后来改过，已保留", putWord: "把这句写到总览最上面", letter: "按字面找的",
    tell: "记一下：看第一讲", told: "记下了：看第一讲", lecture: "看第一讲", ask: "接下来先做哪几件？", list: ["配好环境", "复习线性代数", "买一本书"], set: "放进接下来 2 件",
    auto: "每周的新讲解", came: "这周有两篇", failed: "这次没做成", close: "关掉", main: "主线", over: "总览", fresh: "有新的回复",
  },
  en: {
    name: "Machine learning", first: "What is “Machine learning” for? One sentence is enough.", drop: "Drag in what you already have.", keep: "Take into “Machine learning”", say: "Derive it by hand, then write it from scratch!", kept: "Derive it by hand, then write it from scratch!", reply: "Two things.",
    derive: "Deriving backpropagation", other: "Groceries", link: "A first course in machine learning", worded: "At the top of the overview now", undo: "Undo", takeBack: "Undo", changed: "Kept: it changed since", putWord: "Put this at the top of the overview", letter: "Found by the words alone",
    tell: "Note: read lecture one", told: "Noted: Read lecture one", lecture: "Read lecture one", ask: "What should I do first?", list: ["Set up the tools", "Go over linear algebra", "Buy a book"], set: "2 added to next up",
    auto: "New explanations every week", came: "Two new ones this week", failed: "Didn’t work this time", close: "Close", main: "Main thread", over: "Overview", fresh: "New reply",
  },
};
/** Said at length, what Zirma makes of it, and the goal become another one. */
const LONG = {
  zh: { say: "想把机器学习从头学一遍，每天在一个网站上做一道题，推导都自己写，三月前能从零写出一个小模型，再讲给朋友听", line: "三月前从零写出一个小模型", theirs: "你的原话", turn: "不讲给朋友了，六月前找到一份实习", another: "六月前找到一份实习", now: "总览最上面写的是：", offer: "总览最上面换成", put: "换上" },
  en: { say: "I want to go through machine learning from the start, one problem a day on a site I like, every derivation by hand, and to have written a small model from scratch by March", line: "Write a small model from scratch by March", theirs: "In your words", turn: "Never mind the model: I want an internship by June", another: "I want an internship by June", now: "At the top of the overview: ", offer: "At the top of the overview, instead", put: "Use it" },
};
const COURSE = "https://course.example.edu/ml";
/** A link the user tells Zirma to put here, and to take off. */
const PUT = {
  zh: { say: "把那个入门课加到这里", in: "放进了链接：", off: "把它拿掉吧", out: "从这个主题拿掉了：" },
  en: { say: "Put that course here", in: "In its links: ", off: "Take it off again", out: "Taken out of this folder: " },
};
const TIDY = { overlaps: [], outside: [], sideways: false };

async function until(check, message) {
  for (const end = Date.now() + 5000; Date.now() < end;) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(message);
}

/** The world: two notes and a link of the user's, and a stand-in that does what is said, or fails at everything. */
async function open(t, { locale, width, height = 820, answers = true, colorScheme = "light" }) {
  const w = WORDS[locale], browser = await chrome(t), { dataDir, serve } = throwawayWorld(t, "goal-start");
  const notes = createNotesModule({ defaultRoot: join(dataDir, "Notes") });
  const goals = createGoalsModule({
    notes, todos: (world) => listTodos(world, { includeDone: true }), links: (world) => listClips(world),
    todoList: { add: (world, todo) => addTodo(world, todo).todo, mark: (world, id, status) => { updateTodo(world, { id }, { status }); }, remove: (world, id) => { deleteTodo(world, { id }); } },
  });
  const { home, base, op } = await serve({ modules: [todoModule, notes, goals, createLinksModule({ dir: join(dataDir, "links"), fetchCard: async () => null })], engine: { submit: async (request, signal) => {
    if (!answers) throw new Error("no model");
    const use = (name, params) => request.tools.find((tool) => tool.name === name).execute(params, signal);
    if (request.goal === w.say) {
      await use("goal_purpose", { words: w.kept.replace(/[，,！!]/g, " ") });
      await use("goal_look", { words: [w.derive, w.link] });
      await use("goal_offer", { items: [`page:${w.derive}`, COURSE] });
      return { reply: w.reply };
    }
    const long = LONG[locale];
    if (request.goal === long.say) { await use("goal_purpose", { words: long.say, line: long.line }); return { reply: w.reply }; }
    if (request.goal.startsWith(long.turn)) { await use("goal_purpose", { words: long.another }); return { reply: w.reply }; }
    if (request.goal.startsWith(w.tell)) {
      const made = await use("todo_add", { title: w.lecture });
      const id = listTodos(home.world).find((todo) => todo.title === w.lecture)?.id;
      assert.ok(id, String(made));
      await use("goal_attach", { goal: w.name, part: `todo:${id}` });
      return { reply: w.reply };
    }
    if (request.goal === PUT[locale].say) { await use("goal_attach", { goal: w.name, part: COURSE }); return { reply: w.reply }; }
    if (request.goal === PUT[locale].off) { await use("goal_detach", { part: COURSE }); return { reply: w.reply }; }
    if (request.goal === w.ask) { await use("goal_next", { todos: w.list.map((title) => ({ title })) }); return { reply: w.reply }; }
    return { reply: `## ${w.came}\n\n- x` };
  } } });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  await op("note.create", { parent: null, title: w.derive });
  await op("note.create", { parent: null, title: w.other });
  await op("link.save", { url: COURSE, title: w.link });
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === "en" ? "en-US" : "zh-CN", colorScheme });
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
  const page = await context.newPage(), broke = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => broke.push(error.message));
  const chat = page.locator(".dk-sheet.dk-talk"), field = chat.locator(".dk-ask .ask-form [role=combobox]");
  let nth = 0;
  return {
    home, base, op, page, w, broke, chat, field,
    item: () => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item")),
    /** The goal as the home node has it. */
    goal: async () => (await (await fetch(`${base}/api/state`)).json()).modules.goal.goals[0],
    kept: async (id) => (await (await fetch(`${base}/api/queries/goal.items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: { id } }) })).json()).result.kept,
    todos: () => listTodos(home.world).map((todo) => todo.title).toSorted(),
    async say(words) { await field.fill(words); await field.press("Enter"); await chat.locator(".said", { hasText: words }).waitFor(); },
    /** An automation run now. */
    async run(id, requestId) {
      const ran = await fetch(`${base}/api/automations/${id}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId }) });
      assert.ok(ran.ok, `${ran.status} ${await ran.text()}`);
    },
    /** A row at the top of the side, out of its drawer where it is one. */
    async press(name) {
      const chip = page.locator(".dk-chip");
      if (await chip.count()) await chip.first().click();
      await page.locator(".gl-nav button", { hasText: name }).first().click();
      await until(async () => !(await page.locator(".notes[data-drawer]").count()), "the drawer folded away");
      await page.waitForTimeout(300);
    },
    async tidy(name) {
      assert.deepEqual(await untidy(page), TIDY, name);
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `goal-start-${locale}-${width}${colorScheme === "dark" ? "-dark" : ""}${answers ? "" : "-none"}-${++nth}.png`) });
    },
    /** The card for a new goal, its name written and sent; on its main thread then, with the page's line and the cursor in
     * the bar. */
    async begin() {
      await page.goto(`${base}/#p=goal.home&item=new`);
      await page.locator(".gl-card input").fill(w.name);
      await page.locator(".gl-card input").press("Enter");
      await chat.locator(".dk-talk-blank").getByText(w.first).waitFor();
      assert.ok((await chat.locator(".dk-talk-blank").textContent()).includes(w.drop));
      assert.match(await this.item(), /\/t\/main$/);
      await until(() => field.evaluate((element) => element === document.activeElement), "the cursor is in the bar");
      return (await this.goal()).id;
    },
  };
}

for (const { locale, width, colorScheme } of [{ locale: "zh", width: 1180 }, { locale: "en", width: 1180, colorScheme: "dark" }, { locale: "zh", width: 760 }, { locale: "en", width: 900 }]) {
  test(`A goal begins (${locale}, ${width}px): asked what it is for, the words kept, what they have found, to-dos and results under their turns`, async (t) => {
    const world = await open(t, { locale, width, colorScheme }), { page, w, chat, op, home } = world;
    const id = await world.begin();
    await world.tidy("the line");

    // Something let go there is the goal's, and the thread stays where it is.
    const come = await page.evaluateHandle((url) => { const data = new DataTransfer(); data.setData("text/uri-list", url); data.setData("text/plain", url); return data; }, COURSE);
    await chat.dispatchEvent("dragenter", { dataTransfer: come });
    const zone = page.locator(".dk-zone");
    await zone.waitFor();
    assert.deepEqual(await zone.allTextContents(), [w.keep]);
    await world.tidy("something held over it");
    await zone.dispatchEvent("drop", { dataTransfer: come });
    await until(async () => (await world.kept(id)).length === 1, "it was taken in");
    assert.match(await world.item(), /\/t\/main$/);

    // What it is for: at the top of the overview, as written; found: one is the goal's already, so only the other shows.
    await world.say(w.say);
    await chat.getByText(w.worded).waitFor();
    assert.equal((await world.goal()).sentence, w.kept);
    const found = chat.locator(".th-found li");
    assert.deepEqual(await found.locator(".th-found-name > span:nth-of-type(2)").allTextContents(), [w.derive]);
    assert.equal(await chat.locator(".receipts li").count(), 0, "said under the turn, not listed as well");
    await world.tidy("kept and found");
    await found.first().locator(".th-found-take").click();
    await until(async () => (await world.kept(id)).length === 2, "taken with its ＋");
    assert.equal(await found.first().locator(".th-found-take").getAttribute("aria-pressed"), "true");
    await found.first().locator(".th-found-take").click();
    await until(async () => (await world.kept(id)).length === 1, "and put back");

    // Taken back: the line goes, and the overview asks again.
    await chat.locator(".th-receipt", { hasText: w.worded }).getByRole("button", { name: w.undo }).click();
    await until(async () => (await world.goal()).sentence === "", "taken back");
    await chat.getByText(w.worded).waitFor({ state: "detached" });

    // A to-do told outright is on the list; taken back, it is off it and its line is gone.
    await world.say(w.tell);
    const told = chat.locator(".th-receipt", { hasText: w.told });
    await told.waitFor();
    assert.deepEqual(world.todos(), [w.lecture]);
    await world.tidy("told outright");
    await told.getByRole("button", { name: w.undo }).click();
    await told.waitFor({ state: "detached" });
    assert.deepEqual(world.todos(), []);
    // Told again, and given a day elsewhere since: it is not taken off the list, and its line says it was only noted.
    await world.say(`${w.tell} !`);
    await told.waitFor();
    const [{ id: lecture }] = listTodos(home.world);
    await op("todo.update", { id: lecture, patch: { due: "2030-11-12" } });
    await told.getByRole("button", { name: w.undo }).click();
    await page.locator(".tell", { hasText: w.changed }).waitFor();
    assert.equal(await told.getByRole("button").count(), 0);
    assert.deepEqual(world.todos(), [w.lecture]);
    await world.tidy("changed since, kept");
    await op("todo.delete", { id: lecture });
    await told.waitFor({ state: "detached" });

    // A link told to be taken off is off at once, said in one line, and put back from there; told to be put here, it is
    // the goal's at once. Nothing waits for a yes.
    const given = PUT[locale], line = (words) => chat.locator(".th-receipt", { hasText: words + w.link });
    // (What was said at the foot a moment ago stands over the last line until it goes.)
    await page.locator(".tell").waitFor({ state: "detached", timeout: 15_000 });
    await world.say(given.off);
    await line(given.out).waitFor();
    assert.deepEqual(await world.kept(id), []);
    await world.tidy("a link taken off");
    await line(given.out).getByRole("button", { name: w.undo }).click();
    await until(async () => (await world.kept(id)).length === 1, "put back");
    await line(given.out).waitFor({ state: "detached" });
    await op("goal.list_take", { id, list: "kept", items: await world.kept(id) });
    await until(async () => (await world.kept(id)).length === 0, "taken off by hand");
    await world.say(given.say);
    await line(given.in).waitFor();
    assert.equal((await world.kept(id)).length, 1);
    assert.equal(await chat.locator(".receipts li").count(), 0, "said under the turn, not listed as well");
    await world.tidy("a link put in");
    await line(given.in).getByRole("button", { name: w.undo }).click();
    await until(async () => (await world.kept(id)).length === 0, "taken back");
    await line(given.in).waitFor({ state: "detached" });

    // A list to choose from: nothing on it is the user's until they say yes, without what they unticked.
    await world.say(w.ask);
    const list = chat.locator(".th-next");
    await list.waitFor();
    assert.deepEqual(await list.locator("[role=checkbox] > span").allTextContents(), w.list);
    assert.deepEqual(world.todos(), []);
    await list.getByRole("checkbox", { name: w.list[2] }).click();
    assert.equal(await list.getByRole("checkbox", { name: w.list[2] }).getAttribute("aria-checked"), "false");
    await world.tidy("a list to choose from");
    await list.locator(".nt-pri").click();
    await chat.locator(".th-receipt", { hasText: w.set }).waitFor();
    assert.equal(await list.count(), 0);
    assert.deepEqual(world.todos(), w.list.slice(0, 2).toSorted());
    await world.tidy("agreed");
    await page.locator(".tell").getByRole("button", { name: w.takeBack }).click();
    await until(() => world.todos().length === 0, "taken back together");

    // An automation of the goal's comes back while the overview shows: a dot in the side, and a line in the thread.
    const rule = createAutomation(home.world, { name: w.auto, goal: "x", schedule: { at: "09:00", days: [1] } });
    await op("goal.attach", { id, part: `automation:${rule.id}` });
    await world.press(w.over);
    await world.run(rule.id, "run-now");
    const dot = page.locator(`.gl-nav [aria-label="${w.fresh}"]`);
    await dot.waitFor({ state: "attached" });
    await page.waitForTimeout(400);
    await world.tidy("a dot in the side");
    await world.press(w.main);
    const result = chat.locator(".th-result");
    await result.waitFor();
    assert.equal(await result.locator("b").textContent(), w.auto);
    assert.equal(await result.locator("span").textContent(), w.came);
    assert.equal(await dot.count(), 0, "seen");
    await world.tidy("a result");
    // Run again with the thread in view: the line is the newer one's, and nothing pops up to say the same.
    const was = await result.getAttribute("data-notice-item"), cards = page.locator(".says");
    if (await cards.count()) await cards.getByRole("button", { name: w.close }).click();
    await cards.waitFor({ state: "detached" });
    await world.run(rule.id, "run-again");
    await until(async () => (await result.count()) === 1 && (await result.getAttribute("data-notice-item")) !== was, "the line is the newer one's");
    await page.waitForTimeout(500);
    assert.equal(await cards.count(), 0, "in view: no card about it");
    await result.click();
    await until(async () => /\/t\/(?!main$)/.test(await world.item()), "the result opens in its own conversation");
    await chat.getByText(w.came).first().waitFor();
    assert.deepEqual(world.broke, []);
  });
}

for (const { locale, width, colorScheme } of [{ locale: "zh", width: 1180 }, { locale: "en", width: 760, colorScheme: "dark" }]) {
  test(`Said at length (${locale}, ${width}px): one short line, their words kept under it; another line only on a yes; one column, as wide as the overview's bar`, async (t) => {
    const world = await open(t, { locale, width, colorScheme }), { page, w, chat } = world, long = LONG[locale];
    await world.begin();
    await world.say(long.say);
    const receipt = chat.locator(".th-receipt", { hasText: long.now });
    await receipt.waitFor();
    assert.equal(await receipt.locator("b").textContent(), long.line);
    assert.equal((await world.goal()).sentence, long.line);
    // The name, the turns, what is under them and the bar start and end on the same lines.
    const edges = (selector) => page.locator(selector).last().evaluate((element) => { const { left, right } = element.getBoundingClientRect(); return [Math.round(left), Math.round(right)]; });
    // While the side is folded, the way to it is before the name.
    const bar = await edges(".dk-ask .ask-form"), chip = page.locator(".dk-talk .dk-chip");
    assert.deepEqual([await edges(".dk-talk .turn"), await edges(".dk-talk .turn-under"), (await edges(await chip.count() ? ".dk-talk .dk-chip" : ".dk-talk .talk-head-title"))[0]], [bar, bar, bar[0]]);
    await world.tidy("a short line");

    // On the overview: the line, the bar as wide as in the thread, and their words once asked for.
    await world.press(w.over);
    assert.equal(await page.locator(".ov-head h1").textContent(), long.line);
    assert.deepEqual(await edges(".page > .ask .ask-form"), bar, "the bar stays as it is on the way in");
    const theirs = page.locator(".ov-words");
    assert.equal(await theirs.locator("p").count(), 0);
    await theirs.getByRole("button", { name: long.theirs }).click();
    assert.equal(await theirs.locator("p").textContent(), long.say);
    await world.tidy("their words");

    // The goal is another one: the line waits under the turn. A no leaves it, and a yes puts it there, with the way back.
    await world.press(w.main);
    await world.say(long.turn);
    const offer = chat.getByRole("group", { name: long.offer });
    await offer.waitFor();
    assert.ok((await offer.textContent()).includes(long.another));
    assert.equal((await world.goal()).sentence, long.line, "not without a yes");
    await world.tidy("another line");
    await offer.getByRole("button", { name: long.put }).click();
    await offer.waitFor({ state: "detached" });
    await receipt.locator("b", { hasText: long.another }).waitFor();
    assert.equal((await world.goal()).sentence, long.another);
    await world.press(w.over);
    await page.locator(".ov-head h1", { hasText: long.another }).waitFor();
    assert.equal(await theirs.count(), 0, "their own words now: nothing more under them");
    await world.press(w.main);
    await receipt.getByRole("button", { name: w.undo }).click();
    await until(async () => (await world.goal()).sentence === long.line, "the line before is back");
    await world.press(w.over);
    await theirs.getByRole("button", { name: long.theirs }).click();
    assert.equal(await theirs.locator("p").textContent(), long.say, "with their words");
    assert.deepEqual(world.broke, []);
  });
}

for (const { locale, width } of [{ locale: "zh", width: 1180 }, { locale: "en", width: 760 }]) {
  test(`With no model (${locale}, ${width}px) a goal begins too: the words go up by hand, and what has them in it is listed`, async (t) => {
    const world = await open(t, { locale, width, answers: false }), { w, chat } = world;
    const id = await world.begin();
    // An automation came to nothing before anything was said: its line is there, and stays once something is.
    const rule = createAutomation(world.home.world, { name: w.auto, goal: "x", schedule: { at: "09:00", days: [1] } });
    await world.op("goal.attach", { id, part: `automation:${rule.id}` });
    await world.run(rule.id, "run-now");
    const result = chat.locator(".th-result");
    await chat.locator(".dk-talk-blank .th-result").waitFor();
    assert.deepEqual([await result.locator("b").textContent(), await result.locator("span").textContent()], [w.auto, w.failed]);
    await world.tidy("a result in the empty thread");
    await world.say(w.say);
    await chat.getByText(w.letter).waitFor();
    assert.equal(await result.count(), 1, "still there");
    const found = chat.locator(".th-found li");
    assert.ok((await found.locator(".th-found-name > span:nth-of-type(2)").allTextContents()).includes(w.link));
    assert.ok(!(await chat.locator(".th-found").textContent()).includes(w.other));
    await world.tidy("by the letter");
    await chat.getByRole("button", { name: w.putWord }).click();
    await chat.getByText(w.worded).waitFor();
    assert.equal((await world.goal()).sentence, w.say);
    await found.filter({ hasText: w.link }).locator(".th-found-take").click();
    await until(async () => (await world.kept(id)).length === 1, "taken with its ＋");
    assert.ok((await found.count()) >= 1, "the list stays as it is");
    await world.tidy("taken");
    await chat.locator(".th-receipt", { hasText: w.worded }).getByRole("button", { name: w.undo }).click();
    await chat.getByRole("button", { name: w.putWord }).waitFor();
    assert.equal((await world.goal()).sentence, "");
    assert.deepEqual(world.broke, []);
  });
}
