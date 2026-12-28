/** Zirma in an open goal (docs/design/desk.md §17.2–§17.4). The goals page has the bar under it on the folders and on a
 * goal's overview; under what is open the bar is at the foot of the one in use, saying what a question there is about. A
 * question says which goal it comes from and which page it is about (the overview's, or one of the folder's, as a page of
 * the notes), and the tool that reads a goal then needs none named. Asked on the overview, it is said in the main thread,
 * which fills the middle; asked under a page, it is a conversation beside it, in use, named by the question in its head;
 * asked again under it, it goes on; closed, the middle is as it was, and ‹ in the top bar brings it back. A conversation
 * begun on a folder's page is that page's, listed in its "N conversations", and the goal's: the head of its main thread changes
 * to it. In Chinese and English, wide and narrow, nothing overlaps; on a phone the page keeps its dock. A real home node
 * on a throwaway world; a stand-in answers for the model.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createGoalsModule } from "@zirma/module-goals";
import { createNotesModule } from "@zirma/module-notes";
import { listTodos, todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const WORDS = {
  zh: {
    root: "Goals", overviewPage: "Overview", plan: "Plan", name: "面试", sentence: "三月前把常见题型过一遍", todo: "做完 146，补上 put 的淘汰", placeholder: /^问 /, ask: "桌上现在有什么？", askPage: "这一页还差什么？",
    askMore: "那下一步呢？", reply: "清单里有一件。", goals: "目标", hintGoal: "跟主线说…", hintPage: "问这一页…", hintMore: "接着说…", about: "Plan", over: "总览", main: "主线", back: "上一页", askMake: "把这些整理成一页", made: "常见题型",
  },
  en: {
    root: "Goals", overviewPage: "Overview", plan: "Plan", name: "Interviews", sentence: "Cover the common patterns before March", todo: "Finish 146: eviction in put", placeholder: /^Ask /, ask: "What is on the desk now?",
    askPage: "What is this page missing?", askMore: "What next, then?", reply: "One thing is on the list.", goals: "Goals", hintGoal: "Tell the main thread…", hintPage: "Ask about this page…", hintMore: "Go on…",
    about: "Plan", over: "Overview", main: "Main thread", back: "Previous page", askMake: "Make a page of these", made: "Patterns",
  },
};

/** Words that overlap other words or lie outside the window, on the goals page and the bar under it; the one-time hint
 * over the bar's + floats over the page by design and is not counted, and an open menu is a layer of its own. */
const untidy = (page) => page.evaluate(() => {
  const seen = [];
  for (const root of document.querySelectorAll(".goals, .notes:not(.notes .notes), main.page > .ask")) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement, style = getComputedStyle(el);
      if (!node.textContent.trim() || style.visibility === "hidden" || el.closest("[hidden], .nt-widget-source, .pick-tip") || !el.getClientRects().length) continue;
      let clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
      for (let up = el; up && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === "visible") continue;
        const edge = up.getBoundingClientRect();
        clip = { left: Math.max(clip.left, edge.left), top: Math.max(clip.top, edge.top), right: Math.min(clip.right, edge.right), bottom: Math.min(clip.bottom, edge.bottom) };
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const box = { left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) };
        if (box.right - box.left >= 1 && box.bottom - box.top >= 1) seen.push({ el, box, text: node.textContent.trim().slice(0, 24) });
      }
    }
  }
  const overlaps = [], outside = [];
  for (let i = 0; i < seen.length; i++) {
    const a = seen[i];
    if (a.box.right > innerWidth + 1 || a.box.left < -1) outside.push(a.text);
    for (let j = i + 1; j < seen.length; j++) {
      const b = seen[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || !a.el.closest(".talks-menu") !== !b.el.closest(".talks-menu")) continue;
      if (Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 3) overlaps.push(`${a.text} | ${b.text}`);
    }
  }
  return { overlaps, outside };
});
const TIDY = { overlaps: [], outside: [] };

/** A throwaway world with one goal (its overview's page, a plan, a to-do on it), and a stand-in for the model that
 * keeps what each question came with, what it was told, and what goal_read said when called with no goal named. */
async function open(t, locale, width, height = 800) {
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, "goal-ask");
  const notes = createNotesModule({ defaultRoot: join(dataDir, "Notes") });
  const goals = createGoalsModule({ notes, todos: (world) => listTodos(world, { includeDone: true }) });
  const w = WORDS[locale];
  const asked = [];
  let letGo;
  const wanted = new Promise((done) => { letGo = done; });
  const { home, base, op } = await serve({ modules: [todoModule, notes, goals], engine: { submit: async (request, signal) => {
    const read = await request.tools.find((tool) => tool.name === "goal_read").execute({}, signal);
    asked.push({ goal: request.goal, context: request.context, thread: request.thread, read: String(read), told: request.instructions });
    // Asked for a page, it makes one under the plan, once the test lets it.
    if (request.goal === w.askMake) { await wanted; await request.tools.find((tool) => tool.name === "note_add").execute({ title: w.made, text: `${w.sentence}\n`, under: `${folder}/${w.plan}` }, signal); }
    return { reply: w.reply };
  } } });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  const goal = (await op("goal.create", { name: w.name, sentence: w.sentence })).id;
  const folder = `${w.root}/${w.name}`;
  await op("goal.page", { id: goal, which: "route" });
  await op("goal.attach", { id: goal, part: `todo:${(await op("todo.add", { title: w.todo })).id}` });

  const context = await browser.newContext({ viewport: { width, height }, locale: locale === "en" ? "en-US" : "zh-CN" });
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const broke = [];
  page.on("pageerror", (error) => broke.push(error.message));
  const bar = page.locator("main.page > .ask");
  const field = bar.locator(".ask-form [role=combobox]");
  return {
    page, base, op, w, broke, goal, folder, bar, field, letGo,
    /** The question that reached the stand-in, once `count` have. */
    async got(count) {
      const until = Date.now() + 5000;
      while (asked.length < count && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(asked.length, count, "the question reached the engine");
      return asked[count - 1];
    },
    /** The bar is a row under the page's body and inside the window. Measured until it holds (at most 3 s): a slow
     * machine lays the page out late. */
    async under(message) {
      const measure = async () => [await page.locator("main.page > .page-body").boundingBox(), await bar.locator(".ask-form").boundingBox()];
      let [body, row] = await measure();
      for (const until = Date.now() + 3000; (!body || !row || row.y < body.y + body.height - 1) && Date.now() < until; [body, row] = await measure()) await page.waitForTimeout(50);
      assert.ok(body && row && row.y >= body.y + body.height - 1, `${message}: the bar is under the page ${JSON.stringify({ body, row })}`);
      assert.ok(row.x >= 0 && row.x + row.width <= page.viewportSize().width + 0.5, `${message}: the bar is inside the window`);
    },
    shot: async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `goal-ask-${locale}-${width}-${name}.png`) }); },
  };
}

/** The bar drawn at the foot of a sheet or a conversation: its field. */
const footField = (page, where) => page.locator(`${where} > .dk-ask .ask-form [role=combobox]`);

for (const locale of ["zh", "en"]) {
  for (const width of [1180, 760]) {
    test(`Goals (${locale}, ${width}px): the bar under the folders and the overview, at the foot of what is in use; a question there is said in the main thread, or in a conversation beside the page it is about`, async (t) => {
      const { page, base, w, broke, goal, folder, field, got, under, shot } = await open(t, locale, width);
      const item = () => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item"));
      /** The side, unfolded where it is a drawer. */
      const side = async () => { if ((await page.locator(".dk-chip").count()) && !(await page.locator(".notes[data-drawer]").count())) { await page.locator(".dk-chip").first().click(); await page.waitForTimeout(300); } };
      const folded = async () => { await until(async () => !(await page.locator(".notes[data-drawer]").count()), "the drawer folded away"); await page.waitForTimeout(300); };
      const until = async (check, message) => {
        for (const end = Date.now() + 5000; !(await check()) && Date.now() < end;) await page.waitForTimeout(40);
        assert.ok(await check(), message);
      };

      // The folders: the bar is there, as on the other pages.
      await page.goto(`${base}/#p=goal.home`);
      await field.waitFor();
      assert.match(await field.getAttribute("placeholder"), w.placeholder);
      await under("the folders");
      assert.deepEqual(await untidy(page), TIDY, "the folders");
      await shot("folders");

      // A goal's overview: the bar under it, asking about the goal; the question is from this goal, with the overview's
      // page open.
      await page.goto(`${base}/#p=goal.home&item=${goal}`);
      await page.locator(".ov").waitFor();
      assert.equal(await field.getAttribute("placeholder"), w.hintGoal);
      await under("the overview");
      assert.deepEqual(await untidy(page), TIDY, "the overview");
      await shot("overview");
      await field.fill(w.ask);
      await field.press("Enter");
      const first = await got(1);
      assert.equal(first.goal, w.ask);
      assert.deepEqual(first.context, { view: "goal.home", title: w.goals, summary: `${w.name}${locale === "zh" ? "：" : ": "}${w.sentence}`, open: { id: `${folder}/${w.overviewPage}`, title: w.overviewPage, containerId: goal }, things: "note" });
      assert.match(first.read, new RegExp(`^${w.name} \\(${goal}\\)\\n`), "goal_read needs no goal named");
      assert.match(first.read, /\nThe user is on its overview or in its main thread\.\n/);
      assert.ok(first.told.includes(w.todo), "the main thread is told what the goal has");
      assert.ok(!first.read.includes(w.todo), "and goal_read leaves no second list there, to go out of date");
      // The main thread fills the middle, the answer in it, the bar at its foot asking more. No card over the bar: the
      // answer is in the conversation.
      const mainThread = page.locator(".dk-sheet.dk-talk");
      await mainThread.locator(".conversation").getByText(w.reply).waitFor();
      assert.equal(await mainThread.locator(".talk-head-title").textContent(), w.main);
      assert.equal(await page.locator(".dk-sheet").count(), 1);
      assert.equal(await page.locator(".ov").count(), 0);
      await until(async () => (await item()) === `${goal}/t/main`, "the address names the main thread");
      assert.equal(await footField(page, ".dk-sheet.dk-talk").getAttribute("placeholder"), w.hintMore);
      await until(() => footField(page, ".dk-sheet.dk-talk").evaluate((el) => el === document.activeElement), "the cursor came along");
      assert.equal(await page.locator(".ask-card").count(), 0);
      assert.deepEqual(await untidy(page), TIDY, "the main thread");
      await shot("main-thread");
      // Asked again there, it goes on; asked again on the overview, too.
      await footField(page, ".dk-sheet.dk-talk").fill(w.askMore);
      await footField(page, ".dk-sheet.dk-talk").press("Enter");
      const second = await got(2);
      assert.equal(second.thread, first.thread, "the same conversation");
      await mainThread.locator(".conversation").getByText(w.askMore).waitFor();
      await side();
      await page.locator(".gl-nav button", { hasText: w.over }).click();
      await page.locator(".ov").waitFor();
      await under("the overview again");

      // One of the folder's pages: the bar is at its sheet's foot, asking about it; that page is what "this page"
      // means, as a page of the notes.
      await page.goto(`${base}/#p=goal.home&item=${encodeURIComponent(`${goal}/p/${w.plan}`)}`);
      await page.locator(".nt-doc:not([data-bench])").waitFor();
      await folded();
      const pageField = footField(page, ".dk-sheet[data-use]");
      await pageField.waitFor();
      assert.equal(await pageField.getAttribute("placeholder"), w.hintPage);
      assert.equal(await page.locator("main.page > .ask").count(), 0, "no bar under the page");
      const [sheetBox, lineBox] = await page.evaluate(() => [".dk-sheet[data-use]", ".dk-sheet[data-use] > .dk-ask"].map((q) => document.querySelector(q).getBoundingClientRect().toJSON()));
      assert.ok(lineBox.bottom <= sheetBox.bottom + 0.5 && lineBox.bottom >= sheetBox.bottom - 2 && lineBox.left >= sheetBox.left, `the bar is the sheet's foot: ${JSON.stringify([sheetBox, lineBox])}`);
      assert.ok(lineBox.right <= width + 0.5, "the bar is inside the window");
      assert.deepEqual(await untidy(page), TIDY, "a page of the folder");
      await shot("page-line");
      await pageField.fill(w.askPage);
      await pageField.press("Enter");
      const third = await got(3);
      assert.deepEqual(third.context.open, { id: `${folder}/${w.plan}`, title: w.plan, containerId: goal });
      assert.equal(third.context.things, "note");
      assert.ok(third.read.includes(`Open now: ${w.plan} [page:${folder}/${w.plan}]`), third.read);
      assert.notEqual(third.thread, first.thread, "a new conversation");
      // It is a sheet beside the page, in use, the bar at its foot; the page stays out. Its head names it by the
      // question, and the address names it.
      const chatSheet = page.locator(".dk-sheet.dk-talk");
      await chatSheet.locator(".conversation").getByText(w.reply).waitFor();
      assert.equal(await chatSheet.getAttribute("data-use"), "true");
      await chatSheet.locator(".talk-head-title", { hasText: w.askPage }).waitFor();
      assert.equal((await chatSheet.locator(".talk-head-place").textContent()).trim(), w.about);
      assert.equal(await footField(page, ".dk-sheet.dk-talk").getAttribute("placeholder"), w.hintMore);
      // The bar moved with its cursor: the next words go straight on.
      await until(() => footField(page, ".dk-sheet.dk-talk").evaluate((el) => el === document.activeElement), "the cursor came along to the conversation's foot");
      assert.equal(await page.locator(".dk-sheet:not(.dk-talk)").count(), 1, "the page stays out");
      // Beside it while the middle has room for two (MiddleSheets.tsx ONE_UNDER); else the conversation alone.
      const room = await page.locator(".dk").evaluate((el) => el.getBoundingClientRect().width);
      assert.equal(await page.locator(".dk-sheet:not(.dk-talk)").isVisible(), room >= 820, `the page ${room >= 820 ? "beside it" : "put by"} in a middle ${room}px wide`);
      await until(async () => (await item()) === `${goal}/t/${third.thread}`, "the address names the conversation");
      assert.equal(await page.locator(".topbar .dk-name").count(), 0, "the top bar is the app's own");
      assert.equal(await page.locator(".ask-card").count(), 0);
      assert.deepEqual(await untidy(page), TIDY, "the conversation beside the page");
      await shot("page-chat");
      // Asked under it, it goes on, about the same page.
      await footField(page, ".dk-sheet.dk-talk").fill(w.askMore);
      await footField(page, ".dk-sheet.dk-talk").press("Enter");
      const fourth = await got(4);
      assert.equal(fourth.thread, third.thread);
      assert.deepEqual(fourth.context.open, { id: `${folder}/${w.plan}`, title: w.plan, containerId: goal });
      await chatSheet.locator(".conversation").getByText(w.askMore).waitFor();
      assert.equal(await chatSheet.count(), 1);

      // "Close": the middle as it was before the question, the bar back at the page.
      await chatSheet.locator(".dk-close").click();
      await chatSheet.waitFor({ state: "detached" });
      await pageField.waitFor();
      await until(async () => (await item()) === `${goal}/p/${w.plan}`, "the address names the page again");
      // The conversation begun here is this page's: the home node files it under the note, and the page's "N conversations"
      // lists it (a page in the middle has no list of conversations at its foot).
      const refs = async (module) => (await (await fetch(`${base}/api/refs?${new URLSearchParams({ module, id: `${folder}/${w.plan}` })}`)).json()).conversations.length;
      for (const end = Date.now() + 3000; (await refs("note")) < 1 && Date.now() < end;) await page.waitForTimeout(50);
      assert.deepEqual([await refs("note"), await refs("goal")], [1, 0]);
      assert.equal(await page.locator(".dk-sheet #page-talks, .dk-sheet .nt-steps").count(), 0, "no list of conversations at its foot, no previous and next");
      await page.locator(".dk-sheet[data-use] .nt-top .nt-jump").click();
      await page.locator(".dk-sheet[data-use] .talks-menu").getByText(w.askPage).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".talks-menu").waitFor({ state: "detached" });
      assert.deepEqual(await untidy(page), TIDY, "folded");
      await shot("folded");
      // ‹ in the top bar brings it back, in use, beside the page it was asked about.
      await page.getByRole("button", { name: w.back }).click();
      await chatSheet.locator(".conversation").getByText(w.askMore).waitFor();
      assert.equal(await chatSheet.getAttribute("data-use"), "true");
      assert.equal(await page.locator(".dk-sheet:not(.dk-talk)").count(), 1, "the page it was about comes back with it");
      await until(async () => (await item()) === `${goal}/t/${third.thread}`, "the address names the conversation again");
      // The side lists the page, lit, and no conversation; the head of this one changes to the goal's main thread, and
      // there back to this one.
      await side();
      assert.deepEqual(await page.locator(".side-host .nt-node, .notes[data-drawer] .nt-node").evaluateAll((all) => all.filter((one) => one.hasAttribute("data-lit")).map((one) => one.querySelector(".nt-node-main").textContent.trim())), [w.plan]);
      assert.equal(await page.locator(".gl-nav, .gl-tree, .gl-group").getByText(w.askPage).count(), 0);
      if (await page.locator(".notes[data-drawer]").count()) await page.locator(".nt-scrim").click({ position: { x: width - 20, y: 300 } });
      await folded();
      await chatSheet.locator(".talk-head-pick").click();
      await page.locator(".talks-menu").getByText(w.askPage).waitFor();
      assert.deepEqual(await untidy(page), TIDY, "the goal's conversations");
      await shot("chats");
      await page.locator(".talks-menu").getByText(w.main).click();
      await chatSheet.locator(".talk-head-title", { hasText: w.main }).waitFor();
      await until(async () => (await item()) === `${goal}/t/main`, "the main thread in its place");
      assert.equal(await page.locator(".dk-sheet:not(.dk-talk)").count(), 1, "beside the page still");
      assert.deepEqual(broke, []);
    });
  }

  test(`A page Zirma makes (${locale}, 1180px): asked for beside a page, it takes the place of that page once it is in use again`, async (t) => {
    const { page, base, w, broke, goal, got, letGo, shot } = await open(t, locale, 1180);
    const item = () => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item"));
    await page.goto(`${base}/#p=goal.home&item=${encodeURIComponent(`${goal}/p/${w.plan}`)}`);
    const field = footField(page, ".dk-sheet[data-use]");
    await field.waitFor();
    await field.fill(w.askMake);
    await field.press("Enter");
    await got(1);
    // The answer has its own sheet beside the page. The page is gone back to while Zirma is at it, by its head: the
    // cursor is in no words, so the new page opens instead of only being told.
    await page.locator(".dk-sheet.dk-talk").waitFor();
    await page.locator(".dk-sheet:not(.dk-talk) .nt-top").click({ position: { x: 300, y: 12 } });
    await page.locator(".dk-sheet:not(.dk-talk)[data-use]").waitFor();
    letGo();
    await page.waitForFunction((title) => document.querySelector(".dk-sheet[data-use] .nt-title")?.value === title, w.made);
    assert.equal(await item(), `${goal}/p/${w.plan}/${w.made}`);
    assert.deepEqual(await untidy(page), TIDY);
    await shot("made");
    assert.deepEqual(broke, []);
  });

  test(`Goals (${locale}, a phone): the page keeps its dock, and nothing overlaps`, async (t) => {
    const { page, base, goal, broke, shot } = await open(t, locale, 390, 780);
    await page.goto(`${base}/#p=goal.home&item=${goal}`);
    await page.locator(".ov-todo").first().waitFor();
    await page.locator(".dock-zirma").first().waitFor();
    assert.deepEqual(await untidy(page), TIDY);
    await shot("phone");
    assert.deepEqual(broke, []);
  });
}

for (const locale of ["en", "zh"]) test(`A borrowed page keeps the enclosing goal for questions and follow-ups (${locale})`, async (t) => {
  const { page, base, op, goal, w, got, broke } = await open(t, locale, 1280);
  await op("goal.create", { name: "Other" });
  const note = await op("note.create", { parent: "Goals/Other", title: "Chapter", body: "Example" });
  await op("goal.list_add", { id: goal, list: "kept", items: [{ kind: "page", page: note.id }] });
  await page.goto(`${base}/#p=goal.home&item=${encodeURIComponent(goal + "/n/" + note.id)}`);
  const field = footField(page, ".dk-sheet[data-use]");
  for (const [i, question] of [w.askPage, w.askMore].entries()) {
    await field.fill(question);
    await field.press("Enter");
    const turn = await got(i + 1);
    assert.deepEqual([turn.context.open.id, turn.context.open.containerId], [note.id, goal]);
    assert.ok(turn.read.startsWith(`${w.name} (${goal})`), turn.read);
    assert.ok(turn.read.includes(`[page:${note.id}]`));
    await page.getByText(w.reply, { exact: true }).first().waitFor();
  }
  assert.deepEqual(broke, []);
});
