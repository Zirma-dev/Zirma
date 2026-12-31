/** One search for everything (style.md §7, desk.md §17.1): ⌘K, the magnifier at the top right and the row at the top of
 * the phone's sheet all open the same one, on every page. It finds goals, their workbenches and the links kept in them
 * beside all the rest; among the goals it lists those lately open and every goal before anything is typed. What was
 * being written stays, and the cursor goes back to it. No page's side has a field of its own to find its things: Notes'
 * has the + on its heading. In both languages, wide, narrow and on a phone, on a real home node over a throwaway world;
 * no model is asked, no site reached.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build; SHOTS=<folder> keeps screenshots. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createGoalsModule } from "@zirma/module-goals";
import { createLinksModule, listClips } from "@zirma/module-links";
import { createNotesModule } from "@zirma/module-notes";
import { listTodos, todoModule } from "@zirma/module-todo";
import { chrome, settled, throwawayWorld } from "./browser.mjs";
import { untidy } from "./goalWorld.mjs";

const WORDS = {
  zh: {
    search: "搜索", goals: "目标", recent: "最近", pages: "页面", yours: "你的", fresh: "新页面", untitled: "无标题", away: "已归档",
    names: ["机器学习", "学数据库", "写一篇随笔"], derive: "反向传播的推导", symbols: "符号表", bench: "推导逻辑回归", link: "从零写神经网络", loose: "买菜清单", todo: "整理机器学习的书", typed: "刚写的一句",
  },
  en: {
    search: "Search", goals: "Goals", recent: "Recent", pages: "Pages", yours: "Yours", fresh: "New page", untitled: "Untitled", away: "Archived",
    names: ["Machine learning", "Databases", "An essay"], derive: "Deriving backpropagation", symbols: "Symbols", bench: "Derive logistic regression", link: "Networks from scratch", loose: "Shopping list", todo: "Sort the machine learning books", typed: "A line just written",
  },
};
const SITE = "https://course.example.edu/zero-to-hero";
const TIDY = { overlaps: [], outside: [], sideways: false };

/** Three goals, the last put away: the first with two notes, a link and a workbench of the two. A note outside them, and
 * a to-do that has the first goal's name in it. */
async function open(t, { locale, width, height = 800, phone = false, colorScheme = "light" }) {
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, "one-search");
  const notes = createNotesModule({ defaultRoot: join(dataDir, "Notes") });
  const links = createLinksModule({ fetcher: async (url) => ({ url }), icons: async () => null, covers: async () => null });
  const goals = createGoalsModule({ notes, todos: (world) => listTodos(world, { includeDone: true }), links: (world) => listClips(world) });
  const w = WORDS[locale];
  const { home, base, op } = await serve({ modules: [todoModule, links, notes, goals] });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  const ids = [], folder = `Goals/${w.names[0]}`;
  for (const name of w.names) ids.push((await op("goal.create", { name })).id);
  await op("note.icon", { id: `${folder}/Overview`, icon: "flask" });
  for (const title of [w.derive, w.symbols]) await op("note.create", { parent: folder, title, body: `${title}\n` });
  await op("note.create", { title: w.loose, body: `${w.loose}\n` });
  await op("link.save", { url: SITE, title: w.link });
  await op("goal.list_add", { id: ids[0], list: "kept", items: [{ kind: "web", url: SITE }, { kind: "page", page: w.loose }] });
  await op("goal.bench_make", { id: ids[0], bench: "derive", name: w.bench, items: [w.derive, w.symbols].map((title) => ({ kind: "page", page: `${folder}/${title}` })) });
  await op("goal.archive", { id: ids[2] });
  await op("todo.add", { title: w.todo });

  const context = await browser.newContext({ viewport: { width, height }, locale: locale === "en" ? "en-US" : "zh-CN", colorScheme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
  const page = await context.newPage(), broke = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => broke.push(error.message));
  const pal = page.locator(".palette"), field = pal.locator("input");
  const one = {
    page, w, ids, broke, op, pal, field, home,
    go: async (view, item = "") => { await page.goto(`${base}/#p=${view}${item && `&item=${encodeURIComponent(item)}`}`); },
    /** Its rows as they stand: what each is, its name, and the small words after it. */
    rows: () => pal.locator("[role=option]").evaluateAll((all) => all.map((row) => [row.dataset.kind, row.querySelector(".pal-label").textContent, row.querySelector("small")?.textContent].filter(Boolean).join("|"))),
    /** Those of the goals' kinds. */
    ofGoals: async () => (await one.rows()).filter((row) => /^(view|goal|bench)\|/.test(row)),
    heads: () => pal.locator(".pal-head").allTextContents(),
    address: () => page.evaluate(() => { const at = new URLSearchParams(location.hash.slice(1)); return [at.get("p"), at.get("item")]; }),
    async becomes(is, wanted, message = "it becomes so") {
      let now = await is();
      for (const end = Date.now() + 5000; JSON.stringify(now) !== JSON.stringify(wanted) && Date.now() < end; now = await is()) await page.waitForTimeout(40);
      assert.deepEqual(now, wanted, message);
    },
    /** A note of the first goal's, as it is in its file. */
    file: (title) => readFileSync(join(dataDir, "Notes", folder, `${title}.md`), "utf8"),
    async tidy(what) { await settled(page); assert.deepEqual(await untidy(page), TIDY, what); },
    async shot(name) { await settled(page); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `search-${locale}-${width}-${name}.png`) }); },
  };
  return one;
}

for (const locale of ["zh", "en"]) for (const width of [1280, 760]) {
  test(`One search (${locale}, ${width}px): the magnifier at the top right and ⌘K, with the goals in it, from any page`, async (t) => {
    const app = await open(t, { locale, width, colorScheme: width === 760 ? "dark" : "light" }), { page, w, ids, broke, pal, field } = app;
    const [ml, db, essay] = w.names;
    await app.go("todo.list");
    const button = page.locator(".topbar-search");
    await button.waitFor();
    assert.equal(await button.getAttribute("aria-label"), w.search);
    const [at, more] = [await button.boundingBox(), await page.locator(".top-menu > button").boundingBox()];
    assert.ok(at.x + at.width <= more.x + 1 && Math.abs(at.y - more.y) <= 1, "left of the ···, on its line");
    await app.tidy("the top bar");
    await app.shot("0-bar");
    await button.click();
    await field.waitFor();
    await app.becomes(() => field.evaluate((one) => one === document.activeElement), true);
    assert.deepEqual(await app.ofGoals(), [], "away from the goals, none is listed before anything is typed");
    await field.fill(ml);
    await app.becomes(app.ofGoals, [`goal|${ml}`]);
    assert.ok((await app.rows()).includes(`todo|${w.todo}`), "beside all the rest");
    await app.tidy("a goal found");
    await app.shot("1-goal");
    await field.fill(w.bench);
    await app.becomes(app.ofGoals, [`bench|${w.bench}|${ml}`]);
    // A link that is in Links too is one row, that of Links.
    await field.fill(w.link);
    await app.becomes(async () => (await app.rows()).filter((row) => row.startsWith("link|")), [`link|${w.link}|course.example.edu`]);
    // One put away says so.
    await field.fill(essay);
    await app.becomes(app.ofGoals, [`goal|${essay}|${w.away}`]);
    // Put away with nothing chosen, the cursor is back on the button; the workbench chosen, it opens as it is.
    await page.keyboard.press("Escape");
    await pal.waitFor({ state: "detached" });
    assert.equal(await button.evaluate((one) => one === document.activeElement), true);
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill(w.bench);
    await pal.locator("[data-kind=bench]").waitFor();
    await field.press("Enter");
    await page.locator(".gl-top-bench").waitFor();
    assert.equal(await page.locator(".dk-sheet").count(), 2);

    // Among the goals the same one opens: what was open lately and every goal come first, before anything is typed.
    await app.go("goal.home", `${ids[0]}/p/${w.derive}`);
    const words = page.locator(".dk-sheet[data-use] .ProseMirror");
    await words.waitFor();
    await words.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(w.typed);
    await page.keyboard.press("ControlOrMeta+k");
    await field.waitFor();
    assert.deepEqual(await app.ofGoals(), [`view|${w.bench}|${ml}`, `goal|${db}`, `goal|${ml}`]);
    assert.deepEqual((await app.heads()).slice(0, 3), [w.recent, w.goals, w.pages]);
    await app.tidy("over a goal");
    await app.shot("2-in-goal");
    // Put away, the cursor is where the user was writing.
    await page.keyboard.press("Escape");
    await pal.waitFor({ state: "detached" });
    await page.keyboard.type(w.typed);
    await app.becomes(async () => (await words.textContent()).includes(w.typed + w.typed), true, "the words go on where they were");
    // There a link is the goal's own; and what was just written is kept on the way to another goal.
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill(w.link);
    await app.becomes(async () => (await app.rows()).filter((row) => row.startsWith("link|")), [`link|${w.link}|${ml}`]);
    // So is a note it keeps from outside its folder: one row, which opens it there; and one in its folder says whose it is.
    await field.fill(w.loose);
    await page.waitForTimeout(400);
    await app.becomes(async () => (await app.rows()).filter((row) => row.startsWith("note|")), [`note|${w.loose}|${ml}`]);
    await field.fill(w.symbols);
    await app.becomes(async () => (await app.rows()).some((row) => row.startsWith(`note|${w.symbols}|${ml} · `)), true);
    await field.fill(db);
    await app.becomes(app.ofGoals, [`goal|${db}`]);
    await field.press("Enter");
    await app.becomes(app.address, ["goal.home", ids[1]]);
    await app.becomes(async () => app.file(w.derive).includes(w.typed + w.typed), true, "saved");
    await page.keyboard.press("ControlOrMeta+k");
    await field.fill(w.loose);
    await pal.locator("[data-kind=note]").waitFor();
    await field.press("Enter");
    await page.waitForFunction((title) => [...document.querySelectorAll(".dk-sheet .nt-title")].some((one) => one.value === title), w.loose);
    assert.equal((await app.address())[0], "goal.home", "in the goal, not on the notes' page");

    // No side has a field of its own; a new page is made from the heading it comes under.
    await app.go("goal.home");
    await page.locator(".gl-folder").first().waitFor();
    await app.tidy("the shelf");
    await app.shot("3-shelf");
    assert.equal(await page.locator(".sidebar input, .gl-nav input").count(), 0);
    await app.go("note.list");
    await page.locator(".nt-recent-head").waitFor();
    assert.equal(await page.locator(".nt-side input").count(), 0);
    await app.tidy("the notes");
    await app.shot("4-notes");
    if (width === 1280) {
      await page.locator(".nt-side .nt-label", { hasText: w.yours }).getByRole("button", { name: w.fresh }).click();
      await page.waitForFunction((untitled) => document.querySelector(".nt-title")?.value === untitled, w.untitled);
      await page.locator(".nt-side .nt-top-order").waitFor();
      await app.tidy("the order and the + on one heading");
      await app.shot("5-new-page");
    }
    assert.deepEqual(broke, []);
  });
}

for (const locale of ["zh", "en"]) for (const width of [390, 320]) {
  test(`One search on a phone (${locale}, ${width}px): at the top of the sheet, on the shelf, and from a goal's name`, async (t) => {
    const app = await open(t, { locale, width, height: 740, phone: true }), { page, w, ids, broke, pal, field } = app;
    const [ml, db] = w.names;
    await app.go("todo.list");
    await page.locator(".dock-tabs button").first().tap();
    const sheet = page.locator(".sidebar[data-visible]"), row = sheet.locator(".nav-search");
    await row.waitFor();
    await app.tidy("the sheet");
    await app.shot("1-sheet");
    // As big as the rows under it, its icon in line with theirs, clear of the button that closes the sheet.
    const x = (of) => of.locator("svg").first().boundingBox().then((box) => Math.round(box.x));
    assert.equal(await x(row), await x(sheet.locator(".nav-group .nav-item").first()));
    const [box, close] = [await row.boundingBox(), await sheet.locator(".nav-top .icon-btn").boundingBox()];
    assert.ok(box.height >= 44 && box.x + box.width <= close.x, JSON.stringify([box, close]));
    await row.tap();
    await field.waitFor();
    await sheet.waitFor({ state: "detached" });
    await app.becomes(() => field.evaluate((one) => one === document.activeElement), true);
    // A phone has no two things side by side: no workbench is found there.
    await field.fill(w.bench);
    await page.waitForTimeout(300);
    assert.deepEqual(await app.ofGoals(), []);
    await field.fill(ml);
    await app.becomes(app.ofGoals, [`goal|${ml}`]);
    await app.tidy("a goal found");
    await app.shot("2-goal");
    await pal.locator("[data-kind=goal]").tap();
    await app.becomes(app.address, ["goal.home", ids[0]]);
    // The goal's name, over its pages, lists the others.
    await page.locator(".nt-only-narrow").first().tap();
    await app.shot("3-folder");
    await page.locator(".gl-fname").tap();
    await field.waitFor();
    assert.deepEqual(await app.ofGoals(), [`goal|${db}`, `goal|${ml}`]);
    await app.tidy("over a goal");
    await app.shot("4-in-goal");
    await pal.locator("[data-kind=goal]", { hasText: db }).tap();
    await app.becomes(app.address, ["goal.home", ids[1]]);
    await app.go("goal.home");
    await page.locator(".gl-folder").first().waitFor();
    await app.tidy("the shelf");
    await app.shot("5-shelf");
    await page.locator(".page-head").getByRole("button", { name: w.search }).tap();
    await field.waitFor();
    await page.keyboard.press("Escape");
    // Notes' drawer: no field, the + on the heading, as big as a finger needs.
    await app.go("note.list");
    await page.locator(".nt-only-narrow").first().tap();
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".nt-side")).transform === "none");
    assert.equal(await page.locator(".nt-side input").count(), 0);
    await app.tidy("notes' drawer");
    await app.shot("6-notes");
    const add = await page.locator(".nt-side .nt-label-new").boundingBox();
    const each = await page.locator(".nt-side .nt-node .nt-add").first().boundingBox();
    assert.ok(Math.abs(add.x + add.width / 2 - each.x - each.width / 2) <= 2, "over the + of each page");
    assert.ok(add.width >= 40 && add.height >= 32, JSON.stringify(add));
    assert.deepEqual(broke, []);
  });
}
