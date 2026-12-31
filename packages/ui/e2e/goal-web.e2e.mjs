/** A web page in an open goal (docs/design/desk.md §17.4–§17.6; dev-terminal-browser.md §5). In the Mac app a link pressed
 * in the side fills the middle, in the app's browser pane, laid over the place the sheet keeps for it, with a bar over it:
 * back, the address, reload and "Open in your browser"; put beside a page, it has the bigger share. In use, the ask bar at its
 * foot has its eye. Where it was browsed to is kept on the device; the side goes on naming it as the user saved it, and
 * pressed there it comes back where it was browsed to; the goal opens there again. The page beside it closed, it fills the
 * middle; its own × puts it away. The eye, opened, keeps the site in the goal's file; the first time, a tip over it says
 * so, and the pane gives up that strip. A card over the page sends the pane away. Without the pane a link goes to the
 * user's browser, and a web page that was out is a card. "Browser", in "Put beside", opens a blank page beside the thread with
 * the cursor in its address: an address opens, words are searched for, and only ＋ makes the page that shows the goal's.
 * In Chinese and English, wide and narrow; no words overlap.
 * The Mac app's pane is stood in for by a bridge of this test's own (it says what it was told and where it was laid);
 * a real home node on a throwaway world; nothing asks a model, and no site is reached.
 * Run with Chrome installed and ZIRMA_UI_DIR pointing at a Vite build. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createGoalsModule } from "@zirma/module-goals";
import { createLinksModule, listClips } from "@zirma/module-links";
import { createNotesModule } from "@zirma/module-notes";
import { listTodos, todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const WORDS = {
  zh: { root: "Goals", name: "面试", sentence: "三月前把常见题型过一遍", solution: "LRU 题解", cards: ["题库", "数据结构课"], see: /^点一下，让 Zirma 读 problems\.example\.com/, seeing: /^Zirma 能读 problems\.example\.com/, hint: "问这个网页…", tip: "点眼睛，让 Zirma 读这个网站，登录后才看得到的也算", out: "在浏览器里打开", beside: "放在旁边", take: "从这个主题拿掉", main: "主线", back: "上一页" },
  en: { root: "Goals", name: "Interviews", sentence: "Cover the common patterns before March", solution: "LRU write-up", cards: ["Problem bank", "Data structures course"], see: /^Press to let Zirma read problems\.example\.com/, seeing: /^Zirma can read problems\.example\.com/, hint: "Ask about this web page…", tip: "Press the eye to let Zirma read this site, also what only you see signed in", out: "Open in your browser", beside: "Put beside", take: "Take out of this folder", main: "Main thread", back: "Previous page" },
};
const BROWSER = {
  zh: { main: "主线", browser: "浏览器", type: "搜索，或输入网址", words: "滑动窗口", keep: "收进这个主题" },
  en: { main: "Main thread", browser: "Browser", type: "Search, or type an address", words: "sliding window", keep: "Keep in this folder" },
};
const SITES = ["https://problems.example.com/lru-cache", "https://course.example.edu/lecture-9"];
const BROWSED = "https://problems.example.com/p/146";

/** The Mac app's bridge, as the page sees it (preload.cjs), with panes that only say what they were told: each a web page
 * of its own, by the name it is given. A page one goes to has the title "Page at <path>", 30ms after it is told
 * (`__paneTakes` for longer). `__browse(url, from)` is the user following a link inside the pane at `from` (the one in
 * sight, left out), `__press(url)` the user pressing in the one at `url`. */
function standIn() {
  const listeners = new Set(), presses = new Set(), panes = new Map(), calls = [];
  const pane = (id) => {
    if (!panes.has(id)) panes.set(id, { id, state: { open: false, url: "", title: "", loading: false, canGoBack: false, canGoForward: false }, bounds: null, going: 0 });
    return panes.get(id);
  };
  const say = (one, more) => { Object.assign(one.state, more); for (const listener of listeners) listener({ id: one.id, ...one.state }); };
  const titleOf = (url) => `Page at ${new URL(url).pathname}`;
  const at = (url) => [...panes.values()].find((one) => (url ? one.state.url === url : one.state.open));
  // `going`: pages it was sent to and has not yet said it got to.
  window.__panes = () => ({ calls, all: [...panes.values()].map(({ id, state, bounds, going }) => ({ id, url: state.url, shown: state.open, bounds, going })) });
  window.__browse = (url, from) => { const one = at(from); say(one, { loading: true }); say(one, { url, title: titleOf(url), loading: false, canGoBack: true }); };
  window.__press = (url) => { for (const listener of presses) listener(at(url).id); };
  // A picture of a page: a plain blue one, which takes a moment to come.
  const picture = () => { const canvas = document.createElement("canvas"); canvas.width = 40; canvas.height = 30; const pen = canvas.getContext("2d"); pen.fillStyle = "#3355cc"; pen.fillRect(0, 0, 40, 30); return canvas.toDataURL("image/jpeg"); };
  window.alfredDesktop = {
    deviceId: "stand-in-mac", onFocusRun: () => () => {}, onFocusComposer: () => () => {}, onAttention: (listener) => { listener(true); return () => {}; },
    browser: {
      show(bounds, id) { calls.push(["show", id]); pane(id).bounds = bounds; say(pane(id), { open: true }); },
      hide(id) { calls.push(["hide", id]); if (panes.has(id)) say(pane(id), { open: false }); },
      go(url, id) {
        calls.push(["go", url, id]);
        const one = pane(id);
        say(one, { loading: true });
        one.going++;
        setTimeout(() => { one.going--; say(one, { url: new URL(url).href, title: titleOf(url), loading: false, canGoBack: true }); }, window.__paneTakes ?? 30);
      },
      back(id) { calls.push(["back", id]); }, forward(id) { calls.push(["forward", id]); }, reload(id) { calls.push(["reload", id]); },
      close(id) { calls.push(["close", id]); panes.delete(id); },
      picture: async (id) => { calls.push(["picture", id]); await new Promise((done) => setTimeout(done, 60)); return picture(); },
      onState(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      onPress(listener) { presses.add(listener); return () => presses.delete(listener); },
    },
  };
}

/** Words that overlap other words or lie outside the window, in the middle and the bar under it. */
const untidy = (page) => page.evaluate(() => {
  const seen = [];
  for (const root of document.querySelectorAll(".goals, .notes:not(.notes .notes), main.page > .ask, .ev-pop")) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement, style = getComputedStyle(el);
      if (!node.textContent.trim() || style.visibility === "hidden" || el.closest("[hidden]") || !el.getClientRects().length) continue;
      let hidden = false;
      let clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
      for (let up = el; up && up !== document.body; up = up.parentElement) {
        const shown = getComputedStyle(up);
        if (shown.visibility === "hidden" || shown.opacity === "0") { hidden = true; break; }
        if (shown.overflowX === "visible") continue;
        const edge = up.getBoundingClientRect();
        clip = { left: Math.max(clip.left, edge.left), top: Math.max(clip.top, edge.top), right: Math.min(clip.right, edge.right), bottom: Math.min(clip.bottom, edge.bottom) };
      }
      if (hidden) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const box = { left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) };
        if (box.right - box.left >= 1 && box.bottom - box.top >= 1) seen.push({ el, box, text: node.textContent.trim().slice(0, 24) });
      }
    }
  }
  const layer = (el) => (el.closest(".ev-pop") ? "pop" : el.closest(".nt-menu, .nt-history") ? "over" : "page");
  const overlaps = [], outside = [];
  for (let i = 0; i < seen.length; i++) {
    const a = seen[i];
    if (a.box.right > innerWidth + 1 || a.box.left < -1) outside.push(a.text);
    for (let j = i + 1; j < seen.length; j++) {
      const b = seen[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || layer(a.el) !== layer(b.el)) continue;
      if (Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 3) overlaps.push(`${a.text} | ${b.text}`);
    }
  }
  return { overlaps, outside, sideways: document.documentElement.scrollWidth > innerWidth + 1 };
});
const TIDY = { overlaps: [], outside: [], sideways: false };

/** A throwaway world with one goal: a page to work on, and two links it has, saved in Links.
 * `pane`: the page has the Mac app's bridge. `kept(folder)`: what this device kept of what is open before the page opened. */
async function open(t, locale, width, { height = 860, colorScheme = "light", pane = true, kept } = {}) {
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, "goal-web");
  const notes = createNotesModule({ defaultRoot: join(dataDir, "Notes") });
  const links = createLinksModule({ fetcher: async (url) => ({ url }), icons: async () => null, covers: async () => null });
  const goals = createGoalsModule({ notes, todos: (world) => listTodos(world, { includeDone: true }), links: (world) => listClips(world) });
  const w = WORDS[locale];
  const { home, base, op } = await serve({ modules: [todoModule, links, notes, goals] });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  const goal = (await op("goal.create", { name: w.name, sentence: w.sentence })).id;
  const folder = `${w.root}/${w.name}`;
  await op("note.create", { parent: folder, title: w.solution, body: `${w.sentence}\n` });
  const clips = [];
  for (const [n, url] of SITES.entries()) clips.push((await op("link.save", { url, title: w.cards[n] })).clip);
  const query = async (name, input) => (await (await fetch(`${base}/api/queries/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input }) })).json()).result;
  await op("goal.list_add", { id: goal, list: "kept", items: clips.map((clip) => ({ kind: "web", url: clip.url })) });
  const goalFile = (await query("goal.detail", { id: goal })).pages.goal;

  const context = await browser.newContext({ viewport: { width, height }, locale: locale === "en" ? "en-US" : "zh-CN", colorScheme });
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
  if (pane) await context.addInitScript(standIn);
  if (kept) await context.addInitScript(([key, value]) => { if (!sessionStorage.getItem("kept")) { localStorage.setItem(key, value); sessionStorage.setItem("kept", "1"); } }, [`zirma.desk.${goal}/now`, JSON.stringify(kept(folder))]);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const broke = [];
  page.on("pageerror", (error) => broke.push(error.message));
  const opened = [];
  context.on("page", (tab) => { if (tab !== page) { opened.push(tab.url()); void tab.close().catch(() => undefined); } });
  await page.goto(`${base}/#p=goal.home&item=${goal}${kept ? "/d" : `/p/${encodeURIComponent(w.solution)}`}`);
  await page.locator(".dk-sheet").first().waitFor();
  /** The side, which is opened first where it is folded away. */
  const showSide = async () => {
    if ((await page.locator(".dk-chip").count()) && !(await page.locator(".notes[data-drawer]").count())) { await page.locator(".dk-chip").first().click(); await page.waitForTimeout(300); }
    await linkRows().first().waitFor();
  };
  /** The side's links, in their order, and what each is called. */
  const linkRows = () => page.locator(".gl-group").nth(1).locator(".gl-row");
  const sideLinks = () => linkRows().locator(".nt-name").allTextContents();
  /** The row that leads to `url`, to press; and "Put beside", from its ···. */
  const link = async (url) => { await showSide(); return linkRows().nth(SITES.indexOf(url)).locator(".nt-node-main"); };
  const beside = async (url) => {
    await showSide();
    const row = linkRows().nth(SITES.indexOf(url));
    await row.hover();
    await row.locator(".nt-add").click();
    await page.locator(".gl-menu [role=menuitem]", { hasText: w.beside }).click();
  };
  /** The goal's own file as it is kept. */
  const file = () => readFileSync(join(dataDir, "Notes", `${goalFile}.md`), "utf8");
  const until = async (check, message) => {
    const end = Date.now() + 5000;
    while (!(await check()) && Date.now() < end) await page.waitForTimeout(40);
    assert.ok(await check(), typeof message === "function" ? message() : message);
  };
  return {
    page, home, base, w, goal, folder, broke, opened, link, linkRows, showSide, beside, sideLinks, file, until,
    /** The pane in sight, or nothing of one; and every pane there is. */
    pane: () => page.evaluate(() => { const { calls, all } = window.__panes(), out = all.find((one) => one.shown); return { calls, shown: !!out, bounds: out?.bounds ?? null, going: all.reduce((sum, one) => sum + one.going, 0) }; }),
    panes: () => page.evaluate(() => window.__panes().all),
    /** What the middle shows, left then right: a page by its title, a web page by the address in its bar. */
    names: () => page.evaluate(() => [...document.querySelectorAll(".dk-sheet")].filter((one) => one.getClientRects().length)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      .map((one) => (one.classList.contains("dk-web") ? one.querySelector(".dk-web-at input")?.value : one.querySelector(".nt-title")?.value) ?? null)),
    item: () => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("item")),
    /** A picture (SHOTS=<folder>), with a made-up site drawn where the pane is laid: the stand-in draws nothing. */
    shot: async (name) => {
      if (!process.env.SHOTS) return;
      await page.evaluate(() => {
        for (const { bounds, shown, url } of window.__panes?.().all ?? []) {
        if (!shown || !bounds) continue;
        const site = document.createElement("div");
        site.className = "made-up-site";
        Object.assign(site.style, { position: "fixed", left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`, background: "#fff", color: "#1f2328", font: "14px/1.5 -apple-system, sans-serif", padding: "28px 32px", boxSizing: "border-box", overflow: "hidden", zIndex: 9999, borderBottomLeftRadius: "13px", borderBottomRightRadius: "13px" });
        site.innerHTML = url.includes("course.") ? "<div style='color:#666;margin-bottom:22px'>CS 61B · Lectures</div><h2 style='margin:0 0 8px;font-size:20px'>Lecture 9: Hash tables</h2><p>A hash table maps keys to buckets. With a good hash function, looking up, adding and removing are constant time on average.</p><p>What makes a hash function good, how the table grows, and what happens when two keys land in the same bucket.</p><ul><li>Slides</li><li>Recording</li><li>Discussion 5</li></ul>"
          : "<div style='display:flex;gap:10px;align-items:center;margin-bottom:22px'><b style='background:#ffa116;color:#fff;border-radius:6px;padding:2px 8px'>P</b><span style='color:#666'>Problems · Explore · Discuss</span></div><h2 style='margin:0 0 8px;font-size:20px'>146. LRU Cache</h2><p style='color:#2e7d32;margin:0 0 16px'>Medium</p><p>Design a data structure that follows the constraints of a Least Recently Used (LRU) cache.</p><p>Implement the LRUCache class: get(key) returns the value of the key if it exists, otherwise -1; put(key, value) updates the value, or adds the pair, and evicts the least recently used key when the number of keys exceeds the capacity.</p><pre style='background:#f6f8fa;padding:12px;border-radius:8px'>Input: [\"LRUCache\", \"put\", \"put\", \"get\"]\nOutput: [null, null, null, 1]</pre>";
        document.body.append(site);
        }
      });
      await page.screenshot({ path: join(process.env.SHOTS, `web-${locale}-${width}${colorScheme === "dark" ? "-dark" : ""}-${name}.png`) });
      await page.evaluate(() => { for (const site of document.querySelectorAll(".made-up-site")) site.remove(); });
    },
  };
}

/** The hint over the ask bar, shown once: where it lies across the pane, the pane stops above it, and has its place
 * whole once it is put away. */
/** How many times what is under `selector` changes in `ms` while nothing is done, Zirma's figure (which moves by
 * itself) aside. */
const changesIn = (page, selector, ms) => page.evaluate(([selector, ms]) => new Promise((done) => {
  let changes = 0;
  const own = (one) => !(one.target.nodeType === 1 ? one.target : one.target.parentElement)?.closest("svg");
  const watch = new MutationObserver((list) => { changes += list.filter(own).length; });
  watch.observe(document.querySelector(selector), { subtree: true, childList: true, attributes: true, characterData: true });
  setTimeout(() => { watch.disconnect(); done(changes); }, ms);
}), [selector, ms]);

async function hintGone(world) {
  const tip = world.page.locator(".pick-tip");
  await tip.waitFor({ timeout: 1000 }).catch(() => undefined);
  if (!(await tip.isVisible())) return;
  // Read until it has a box: for a moment as the pane is laid, the browser may not have one to give.
  let over = await tip.boundingBox();
  for (const end = Date.now() + 2000; !over && Date.now() < end; over = await tip.boundingBox()) await world.page.waitForTimeout(30);
  if (!over) return;
  const clear = async () => (await world.panes()).every(({ bounds, shown }) => !shown || bounds.x >= over.x + over.width || over.x >= bounds.x + bounds.width || bounds.y + bounds.height <= over.y);
  await world.until(clear, "the pane stops above the hint");
  await tip.getByRole("button").click();
  await world.page.waitForTimeout(100);
}

/** Each web page's pane is laid over the place its sheet keeps for it, once it has followed (a frame or two after the
 * place changed), and no other pane is in sight. */
async function laidOver(world) {
  const now = async () => {
    const places = await world.page.locator(".dk-web").evaluateAll((all) => all.filter((one) => one.getClientRects().length).map((one) => {
      const box = one.querySelector(".dk-web-place").getBoundingClientRect();
      return { url: one.querySelector(".dk-web-at input").value, x: box.left, y: box.top, width: box.width, height: box.height };
    }));
    const out = (await world.panes()).filter((one) => one.shown), sides = ["x", "y", "width", "height"];
    const wrong = places.flatMap((place) => { const bounds = out.find((one) => one.url === place.url)?.bounds; return bounds && sides.every((side) => Math.abs(bounds[side] - place[side]) <= 2) ? [] : [{ place, bounds }]; });
    return places.length && out.length === places.length && !wrong.length ? null : JSON.stringify({ places: places.length, out: out.length, wrong });
  };
  let wrong = await now();
  for (const end = Date.now() + 2000; wrong && Date.now() < end; wrong = await now()) await world.page.waitForTimeout(50);
  assert.equal(wrong, null, "every web page's pane is laid over its place");
}

for (const locale of ["zh", "en"]) {
  test(`a link opens in the pane, alone or beside the work, is kept where it was browsed to, and Zirma sees its site only when let (${locale})`, async (t) => {
    const world = await open(t, locale, 1440);
    const { page, w } = world;
    // A link pressed in the side fills the middle; the pane goes to it.
    await (await world.link(SITES[0])).click();
    await page.locator(".dk-web").waitFor();
    assert.deepEqual(await world.names().then((all) => all.length), 1, "pressed, it fills the middle");
    assert.deepEqual(world.opened, [], "no tab of the user's browser");
    await world.until(async () => (await world.pane()).calls.some(([what, url]) => what === "go" && url === SITES[0]), "the pane goes to the link");
    await world.until(async () => (await page.locator(".dk-web-at input").inputValue()) === SITES[0], "the bar says where it is");
    // The page is there again by ‹; put beside it, the web page is in use.
    await page.getByRole("button", { name: w.back }).click();
    await world.until(async () => !(await world.pane()).shown && (await world.names()).join() === w.solution, "the page as it was, the pane away");
    await world.beside(SITES[0]);
    await page.locator(".dk-web").waitFor();
    assert.equal(await page.locator(".dk-sheet").count(), 2);
    assert.deepEqual(await world.names(), [w.solution, SITES[0]], "beside the page being written");
    // In use: the address names it, by where it was taken out, whatever it is browsed to. The ask bar is at its foot,
    // asking about it, with its eye shut: Zirma does not read a site it was not let.
    await world.until(async () => (await world.item()) === `${world.goal}/w/${SITES[0]}`, "the address names the web page in use");
    await page.locator(".dk-web .dk-ask .dk-eye").waitFor();
    assert.equal(await page.locator(".dk-web .dk-ask [role=combobox]").getAttribute("placeholder"), w.hint);
    assert.equal(await page.locator(".dk-eye").getAttribute("aria-pressed"), "false");
    assert.match(await page.locator(".dk-eye").getAttribute("aria-label"), w.see);
    // And it settles: nothing at its foot changes while nothing is done (a callback made anew each time it was drawn
    // once kept the middle drawing itself without end here, until the Mac app's page ran out of memory).
    const changes = await changesIn(page, ".dk-web .dk-ask", 1000);
    assert.ok(changes < 20, `the line at the web page's foot settles: ${changes} changes in a second`);
    // Beside a page the web page is the bigger one: a site is laid out for a wide window.
    const [paper, site] = await page.evaluate(() => [".dk-mid > .dk-sheet:not(.dk-web)", ".dk-mid > .dk-web"].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().width)));
    assert.ok(site > paper * 1.3, `the web page has the bigger share: ${paper} | ${site}`);
    await hintGone(world);
    // The first time, a tip over the eye says what it does, and the pane gives up the strip it is over.
    assert.equal((await page.locator(".dk-eye-tip").textContent()).trim(), w.tip);
    await world.until(async () => {
      const [tip, laid] = [await page.locator(".dk-eye-tip").boundingBox(), (await world.pane()).bounds];
      return tip && laid && laid.y + laid.height <= tip.y + 1;
    }, "the pane stops above the tip");
    assert.deepEqual(await untidy(page), TIDY, "the line with its eye");
    await world.shot("1-beside");
    // The page being written pressed, it is in use again: the bar goes to its foot, the eye with it, and the pane has
    // its whole place.
    await page.locator(".dk-mid > .dk-sheet:not(.dk-web) .nt-doc").first().click({ position: { x: 40, y: 40 } });
    await world.until(async () => (await world.item()) === `${world.goal}/p/${w.solution}`, "the page being written is in use again");
    assert.equal(await page.locator(".dk-eye").count(), 0, "the eye is in the web page's own line, while it is in use");
    await laidOver(world);
    // Pressed, the web page is in use again (above its buttons, clear of the seam, which takes the pointer a little
    // either side of its line).
    await page.locator(".dk-web-bar").click({ position: { x: 24, y: 4 } });
    await world.until(async () => (await world.item()) === `${world.goal}/w/${SITES[0]}`, "the address names the web page in use");
    await page.locator(".dk-web .dk-ask .dk-eye").waitFor();
    await world.shot("1a-line");
    await page.evaluate((url) => window.__browse(url), BROWSED);
    await world.until(async () => (await page.locator(".dk-web-at input").inputValue()) === BROWSED, "browsed: the bar says where it is now");
    assert.equal(await world.item(), `${world.goal}/w/${SITES[0]}`, "browsing does not change the address");

    // The side goes on calling it what the user saved it as, wherever it was browsed to.
    await page.evaluate(() => { window.__paneTakes = 400; });
    assert.deepEqual(await world.sideLinks(), w.cards);
    assert.deepEqual(await untidy(page), TIDY, "browsed");
    await world.shot("1b-browsed");
    // Another link pressed: it fills the middle. The pane is slow to get there.
    await (await world.link(SITES[1])).click();
    await world.until(async () => (await world.pane()).calls.some(([what, url]) => what === "go" && url === SITES[1]), "the pane goes to the other link");
    assert.equal(await page.locator(".dk-sheet").count(), 1);
    // ‹ in the top bar, pressed before the pane has got to the other, brings the two back, the first one where it was
    // browsed to; the late word of the other's pane is not taken for it.
    await page.getByRole("button", { name: w.back }).click();
    await world.until(async () => (await page.locator(".dk-web-at input").inputValue()) === BROWSED, "the first one is back where it was browsed to");
    assert.deepEqual((await world.pane()).calls.filter(([what]) => what === "go").map(([, url]) => url), SITES, "without being sent there again: its pane is where it was left");
    await world.until(async () => !(await world.pane()).going, "the pane has had its say of every page it was sent to");
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await page.locator(".dk-web-at input").inputValue(), BROWSED, "still there once the pane has had its say");
    await page.evaluate(() => { window.__paneTakes = 30; });
    assert.deepEqual(await world.names(), [w.solution, BROWSED]);

    // The eye opened: the site kept in the goal's file, the tip gone for good; shut again, taken back.
    await page.locator(".dk-eye").click();
    await world.until(async () => /\nreads: problems\.example\.com\n/.test(world.file()), () => `the site is kept in the goal's file: ${world.file()} ${world.broke}`);
    await world.until(async () => (await page.locator(".dk-eye").getAttribute("aria-pressed")) === "true", "the eye says Zirma reads it");
    assert.match(await page.locator(".dk-eye").getAttribute("aria-label"), w.seeing);
    assert.equal(await page.locator(".dk-eye-tip").count(), 0);
    await world.shot("2-seeing");
    await page.locator(".dk-eye").click();
    await world.until(async () => !/reads:/.test(world.file()), "taken back, the file says nothing of it");
    await world.until(async () => (await page.locator(".dk-eye").getAttribute("aria-pressed")) === "false", "the eye is shut again");
    assert.equal(await page.locator(".dk-eye-tip").count(), 0, "the tip does not come back");

    // A menu over one edge of the web page: the pane gives up that strip, or the site would hide it. A page's own menu
    // from the side, and what the ＋ of the line at the web page's foot offers.
    const clearOf = async (menu) => {
      await page.locator(menu).waitFor();
      await world.until(async () => {
        const [over, { bounds, shown }] = [await page.locator(menu).boundingBox(), await world.pane()];
        return !shown || bounds.x >= over.x + over.width || over.x >= bounds.x + bounds.width || bounds.y >= over.y + over.height || over.y >= bounds.y + bounds.height;
      }, `the pane is clear of ${menu}`);
      await page.keyboard.press("Escape");
      await page.locator(menu).waitFor({ state: "detached" });
    };
    const beside = page.locator(".dk-sheet:not(.dk-web) .dk-close");
    await beside.click();
    await world.until(async () => (await page.locator(".dk-sheet").count()) === 1, "the web page alone, next to the side");
    await laidOver(world);
    await page.locator(".gl-nav .nt-node", { hasText: w.solution }).locator(".nt-node-main").click({ button: "right" });
    await clearOf(".nt-tree-menu");
    await page.locator('.dk-web .ask button:has(svg[data-icon="plus"])').click();
    await clearOf(".add-menu");
    await laidOver(world);
    await page.getByRole("button", { name: w.back }).click();
    await world.until(async () => (await page.locator(".dk-sheet").count()) === 2, "beside the page again");

    // A card over the page (the search): the pane steps aside, and comes back when it closes.
    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".pal input").waitFor();
    await world.until(async () => !(await world.pane()).shown, "the pane is away while the card is open");
    await page.keyboard.press("Escape");
    await world.until(async () => (await world.pane()).shown, "and back when it closes");

    // Loaded again, it is as it was left: the web page out, where it was browsed to.
    await page.reload();
    await page.locator(".dk-web").waitFor();
    await world.until(async () => (await world.pane()).calls.some(([what, url]) => what === "go" && url === BROWSED), "the pane goes where the page was browsed to");
    assert.equal(await page.locator(".dk-sheet").count(), 2);
    await laidOver(world);
    // The page beside it put away: the web page has the whole middle, and the pane follows; ‹, and the two are out again.
    await hintGone(world);
    if (await page.locator(".dk-eye-tip").isVisible()) await page.locator(".dk-eye-tip button").click();
    const middle = await page.locator(".dk-mid").boundingBox();
    await page.locator(".dk-sheet:not(.dk-web) .dk-close").click();
    await world.until(async () => (await page.locator(".dk-sheet").count()) === 1, "the page is put away");
    assert.ok(Math.abs((await page.locator(".dk-web").boundingBox()).width - middle.width) <= 2, "the whole middle");
    await laidOver(world);
    assert.deepEqual(await untidy(page), TIDY, "the web page with the whole middle");
    await world.shot("3-wide");
    await page.getByRole("button", { name: w.back }).click();
    await world.until(async () => (await page.locator(".dk-sheet").count()) === 2, "the two again");
    await laidOver(world);
    // Its own ×: the web page is put away, and the pane with it; it stays the goal's, by the name it was saved with.
    await page.locator(".dk-web .dk-close").click();
    await world.until(async () => !(await world.pane()).shown && !(await page.locator(".dk-web").count()), "put away, the pane goes");
    assert.deepEqual(await world.names(), [w.solution]);
    assert.deepEqual(await world.sideLinks(), w.cards);
    assert.deepEqual(world.broke, []);
  });
}

for (const [locale, width, colorScheme] of [["zh", 1440, "light"], ["en", 1280, "dark"], ["zh", 900, "light"]]) {
  test(`the browser beside the thread: blank, an address or a search, and the goal's only when kept (${locale}, ${width}px, ${colorScheme})`, async (t) => {
    const world = await open(t, locale, width, { colorScheme });
    const { page, w } = world, said = BROWSER[locale];
    await page.goto(`${world.base}/#p=goal.home&item=${world.goal}/t/main`);
    await page.locator(".dk-sheet.dk-talk").waitFor();
    const pick = async (words) => {
      await page.locator(".dk-sheet.dk-talk").getByRole("button", { name: w.beside }).click();
      const card = page.locator(".gl-pick");
      await card.waitFor();
      if (words) await card.locator("input").first().fill(words);
      return card;
    };
    const address = page.locator(".dk-web-at input"), listed = () => listClips(world.home.world).length, had = listed();
    const card = await pick();
    await card.getByRole("button", { name: said.browser, exact: true }).waitFor();
    assert.deepEqual(await untidy(page), TIDY, "the card");
    await world.shot("b1-card");
    await card.getByRole("button", { name: said.browser, exact: true }).click();
    await page.locator(".dk-web").waitFor();
    await world.until(() => address.evaluate((el) => el === document.activeElement), "the cursor is in the address");
    assert.equal(await address.getAttribute("placeholder"), said.type);
    assert.ok(!(await world.pane()).shown, "no pane over a blank page");
    assert.deepEqual(await untidy(page), TIDY, "a blank page");
    await world.shot("b2-blank");
    // An address without its scheme opens in its place, and nothing is saved or the goal's.
    await address.fill("problems.example.com/p/146");
    await address.press("Enter");
    await world.until(async () => (await world.pane()).calls.some(([what, url]) => what === "go" && url === BROWSED), "the pane goes there");
    await world.until(async () => (await address.inputValue()) === BROWSED, "the bar says where it is");
    await hintGone(world);
    if (await page.locator(".dk-eye-tip").isVisible()) await page.locator(".dk-eye-tip button").click();
    await laidOver(world);
    assert.deepEqual(await untidy(page), TIDY, "a page of the web, not the goal's");
    await world.shot("b3-open");
    assert.equal(listed(), had, "looked at, not saved");
    // Words are searched for.
    await address.fill(said.words);
    await address.press("Enter");
    const search = `https://www.google.com/search?q=${encodeURIComponent(said.words)}`;
    await world.until(async () => (await world.pane()).calls.some(([what, url]) => what === "go" && url === search), "words are searched for");
    await world.until(async () => (await address.inputValue()) === search, "and the bar says so");
    // On to a page of the results, and ＋: the page that shows is the goal's, and the ＋ is gone.
    const FOUND = "https://guides.example.org/patterns";
    await page.evaluate((url) => window.__browse(url), FOUND);
    await world.until(async () => (await address.inputValue()) === FOUND, "a result followed");
    await page.locator(".dk-web").getByRole("button", { name: said.keep }).click();
    await world.until(() => listed() === had + 1, "saved in Links");
    await world.until(async () => !(await page.locator(".dk-web").getByRole("button", { name: said.keep }).count()), "kept: nothing left to keep");
    assert.ok(listClips(world.home.world).some((one) => one.url === FOUND), "the page that showed, not the search");
    await world.showSide();
    await world.until(async () => (await world.sideLinks()).join() === [...w.cards, "Page at /patterns"].join(), "in the side by its title");
    await world.shot("b4-kept");
    // The ＋ of the links in the side has it too: with the main thread alone, the blank page comes beside it.
    await page.locator(".gl-nav .gl-row", { hasText: said.main }).locator(".nt-node-main").click();
    await page.locator(".dk-web").waitFor({ state: "detached" });
    await world.showSide();
    await page.locator(".gl-group").nth(1).locator(".gl-group-h .nt-ib").click();
    const add = page.locator(".gl-pick");
    await add.getByRole("button", { name: said.browser, exact: true }).waitFor();
    assert.deepEqual(await untidy(page), TIDY, "the card of the links");
    await world.shot("b5-links-add");
    await add.getByRole("button", { name: said.browser, exact: true }).click();
    await page.locator(".dk-web").waitFor();
    await world.until(() => address.evaluate((el) => el === document.activeElement), "the cursor is in the address");
    assert.equal(await page.locator(".dk-sheet").count(), 2);
    await world.shot("b6-links-browser");
    assert.deepEqual(world.broke, []);
  });
}

for (const [locale, width, colorScheme] of [["zh", 1440, "light"], ["en", 1360, "dark"]]) {
  test(`two web pages side by side, each in a pane of its own, and a question is about the one it is asked from (${locale} ${colorScheme})`, async (t) => {
    const world = await open(t, locale, width, { colorScheme });
    const { page, w } = world;
    await (await world.link(SITES[0])).click();
    await page.locator(".dk-web").waitFor();
    await world.beside(SITES[1]);
    await world.until(async () => (await world.names()).join() === SITES.join(), async () => `the second stands beside the first: ${await world.names()}`);
    await hintGone(world);
    if (await page.locator(".dk-eye-tip").isVisible()) await page.locator(".dk-eye-tip button").click();
    await laidOver(world);
    const [first, second] = SITES.map((url) => (all) => all.find((one) => one.url === url).id);
    const ids = await world.panes().then((all) => [first(all), second(all)]);
    assert.notEqual(ids[0], ids[1]);
    const [left, right] = await page.locator(".dk-web").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().width)));
    assert.ok(Math.abs(left - right) <= 1, `they share the middle evenly: ${left} | ${right}`);
    assert.deepEqual(await untidy(page), TIDY);
    await world.shot("two");
    // Each is itself: one goes on, the other stays.
    await page.evaluate(([url, from]) => window.__browse(url, from), [BROWSED, SITES[0]]);
    await world.until(async () => (await world.names()).join() === [BROWSED, SITES[1]].join(), "only the first went on");

    // The bar is at the foot of the one in use. A press inside the other, which this page does not see itself, brings it there.
    const inUse = () => page.locator(".dk-web[data-use] .dk-web-at input").inputValue();
    /** What a question asked now carries: caught on its way, and not answered. */
    const asks = async (words) => {
      const caught = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/runs");
      await page.locator(".dk-ask [role=combobox]").fill(words);
      await page.keyboard.press("Enter");
      return (await caught).postDataJSON().context;
    };
    // Refused: a question that only did not get through would be sent again, as it was, before the next.
    await page.route("**/api/runs", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 400, json: { error: "Not in this test" } }) : route.fallback()));
    assert.equal(await inUse(), SITES[1]);
    assert.deepEqual((await asks("?")).panes, { asked: ids[1], beside: ids[0] });
    await page.evaluate((url) => window.__press(url), BROWSED);
    await world.until(async () => (await inUse()) === BROWSED, "pressed inside, the first is in use");
    await world.until(async () => (await world.item()) === `${world.goal}/w/${SITES[0]}`, "and the address names it");
    await page.locator(".dk-web[data-use] .dk-ask .dk-eye").waitFor();
    assert.equal(await page.locator(".dk-eye").count(), 1);
    assert.deepEqual((await asks("?")).panes, { asked: ids[0], beside: ids[1] });
    // What did not get through is said over the bar, and the pane keeps clear of it until it is put away.
    await page.locator(".ask-over").waitFor();
    await page.locator(".dk-ask [role=combobox]").fill("");
    await page.keyboard.press("Escape");
    await page.locator(".ask-over").waitFor({ state: "detached" });
    await laidOver(world);

    // The seam dragged: a picture stands in for each, from the corner of its place though the place went on while the
    // picture was coming; let go, the panes are back at their new widths.
    const seam = await page.locator(".dk-seam").boundingBox(), across = seam.x + seam.width / 2, down = seam.y + seam.height / 2;
    await page.mouse.move(across, down);
    await page.mouse.down();
    for (let step = 1; step <= 6; step++) await page.mouse.move(across + 20 * step, down);
    await world.until(async () => !(await world.pane()).shown, "both panes are away while the seam is held");
    const pictures = () => page.locator(".dk-web-place").evaluateAll((all) => all.map(({ style }) => [style.backgroundImage.slice(0, 15), style.backgroundPosition]));
    assert.deepEqual(await pictures(), Array(2).fill(['url("data:image', "0px 0px"]));
    await page.mouse.up();
    await laidOver(world);
    await world.until(async () => (await pictures()).every(([image]) => !image), "and the pictures go");

    // Held over them, a page of the goal can take the place of either. Pictures stand in, or the panes would take the
    // drag. Let go on the second, it is in its place, and the first is as it was.
    const row = await page.locator(".gl-nav .nt-node", { hasText: w.solution }).locator(".nt-node-main").boundingBox();
    await page.mouse.move(row.x + 30, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(row.x + 60, row.y + row.height / 2 + 6, { steps: 3 });
    const over = await page.locator(".dk-web").last().boundingBox();
    await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 8 });
    await page.mouse.move(over.x + over.width / 2 + 2, over.y + over.height / 2, { steps: 2 });
    await world.until(async () => !(await world.pane()).shown, "both panes are away");
    assert.deepEqual(await pictures(), Array(2).fill(['url("data:image', "0px 0px"]), "a picture in the place of each");
    assert.equal(await page.locator(".dk-zone").count(), 2);
    assert.equal(await page.locator(".dk-zone[data-hot]").count(), 1);
    assert.deepEqual(await untidy(page), TIDY, "the places");
    await world.shot("two-held");
    await page.mouse.up();
    await world.until(async () => (await world.names()).join() === [BROWSED, w.solution].join(), async () => `the page in the second's place: ${await world.names()}`);
    await laidOver(world);

    // ‹, and the two are out again; the first put away, the second fills the middle. Neither was sent anywhere again.
    await page.getByRole("button", { name: w.back }).click();
    await world.until(async () => (await world.names()).join() === [BROWSED, SITES[1]].join(), "the two again");
    await page.locator(".dk-web .dk-close").first().click();
    await world.until(async () => (await world.names()).join() === SITES[1], "the second fills the middle");
    await laidOver(world);
    const { calls } = await world.pane();
    assert.deepEqual(calls.filter(([what]) => what === "go").map(([, url]) => url), SITES);
    assert.equal(calls.some(([what]) => what === "close"), false, "both are kept");

    // Taken out of the goal, and nothing going back to it any more: its pane is closed, and only its.
    await world.showSide();
    await world.linkRows().nth(0).hover();
    await world.linkRows().nth(0).locator(".nt-add").click();
    await page.locator(".gl-menu [role=menuitem]", { hasText: w.take }).click();
    await world.until(async () => (await world.linkRows().count()) === 1, "off the goal's links");
    await page.locator(".gl-nav .nt-node", { hasText: w.solution }).locator(".nt-node-main").click();
    await page.locator(".dk-beside").click();
    await page.locator(".gl-pick [role=option], .gl-pick button", { hasText: w.main }).first().click();
    await world.until(async () => (await page.locator(".dk-sheet").count()) === 2, "another two are the last ones side by side");
    await page.goto(`${world.base}/#p=goal.home`);
    await page.locator(".dk-mid").waitFor({ state: "detached" });
    await page.goto(`${world.base}/#p=goal.home&item=${world.goal}`);
    await world.until(async () => (await world.pane()).calls.some(([what]) => what === "close"), "its pane is closed");
    assert.deepEqual((await world.pane()).calls.filter(([what]) => what === "close"), [["close", ids[0]]]);
    assert.deepEqual(world.broke, []);
  });
}

for (const [locale, width, colorScheme] of [["zh", 1000, "light"], ["en", 880, "light"], ["zh", 760, "light"], ["zh", 1440, "dark"], ["en", 1180, "dark"]]) {
  test(`a web page beside a page fits the middle (${locale} ${width} ${colorScheme})`, async (t) => {
    const world = await open(t, locale, width, { colorScheme });
    const { page } = world;
    await world.beside(SITES[0]);
    await page.locator(".dk-web").waitFor();
    await world.until(async () => (await page.locator(".dk-web-at input").inputValue()) === SITES[0], "loaded");
    // Put beside from the side, the web page is to be seen, and no drawer is open over it.
    assert.equal(await page.locator(".notes[data-drawer]").count(), 0, "no drawer over the web page");
    // Opened again over the web page, the drawer sends the pane away (it would lie over the drawer), and folded it
    // brings it back.
    if (await page.locator(".dk-chip").count() && await page.locator(".dk-web").isVisible()) {
      await world.until(async () => (await world.pane()).shown, "the pane is laid");
      await page.locator(".dk-chip").click();
      await world.until(async () => !(await world.pane()).shown, "the pane is away while the drawer is open");
      await page.locator(".nt-scrim").click({ position: { x: width - 20, y: 300 } });
      await world.until(async () => (await world.pane()).shown, "and back once it is folded");
    }
    await page.waitForTimeout(400);
    assert.deepEqual(await untidy(page), TIDY);
    await hintGone(world);
    // Opened from the side, the web page is in use, its eye's tip up the first time: closed, the pane has its
    // whole place.
    if (await page.locator(".dk-eye-tip").isVisible()) await page.locator(".dk-eye-tip button").click();
    const visible = await page.locator(".dk-web").isVisible();
    // Too narrow for two, only the one in use shows: the pane is laid only while its sheet is seen.
    if (visible) await laidOver(world); else assert.equal((await world.pane()).shown, false);
    await world.shot("narrow");
    assert.deepEqual(world.broke, []);
  });
}

for (const locale of ["zh", "en"]) {
  test(`the eye says what the home node has: not shut while the site may still be read, whatever became of the press (${locale})`, async (t) => {
    const world = await open(t, locale, 1180), { page, base } = world, eye = page.locator(".dk-eye");
    const kept = () => /\nreads: (.*)\n/.exec(world.file())?.[1] ?? "", seeing = () => eye.getAttribute("aria-pressed");
    const op = async (name, input) => { const answer = await fetch(`${base}/api/ops/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: crypto.randomUUID(), input }) }); assert.ok(answer.ok, await answer.text()); };
    await op("goal.update", { id: world.goal, reads: ["problems.example.com"] });
    await (await world.link(SITES[0])).click();
    await eye.waitFor();
    await world.until(async () => (await seeing()) === "true", "let before, the eye is open");
    await hintGone(world);

    // Pressed, and not kept yet: still open. Then it could not be: still open, and it says so.
    let answer;
    const may = new Promise((done) => { answer = done; });
    await page.route("**/api/ops/goal.update", async (route) => { await may; await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "disk full" }) }); }, { times: 1 });
    await eye.click();
    await world.until(async () => (await eye.getAttribute("aria-busy")) === "true", "it is being kept");
    assert.equal(await seeing(), "true");
    answer();
    await page.locator(".tell[data-kind=failed]").waitFor();
    await world.until(async () => (await eye.getAttribute("aria-busy")) === null, "it was not");
    assert.deepEqual([await seeing(), kept()], ["true", "problems.example.com"]);
    assert.deepEqual(await untidy(page), TIDY, "the press that failed");
    await world.shot("3-not-kept");

    // Another window lets another site be read just before this press gets there: this one is taken back all the same.
    await page.route("**/api/ops/goal.update", async (route) => { await op("goal.update", { id: world.goal, reads: ["problems.example.com", "blog.example.org"] }); await route.continue(); }, { times: 1 });
    await eye.click();
    await world.until(async () => (await seeing()) === "false", "shut");
    assert.equal(kept(), "blog.example.org");
    assert.deepEqual(world.broke, []);
  });
}

test("without the Mac app's pane a link goes to the user's browser, and a web page that was out is a card", async (t) => {
  const kept = (folder) => { const solution = `${folder}/${WORDS.zh.solution}`; return { left: solution, right: SITES[1], use: "left", web: { [SITES[1]]: { url: SITES[1], title: "Lecture 9" } } }; };
  const world = await open(t, "zh", 1440, { pane: false, kept });
  const { page, w } = world;
  await page.locator(".dk-web-card").waitFor();
  assert.equal(await page.locator(".dk-web-card b").textContent(), w.cards[1], "by the name it was saved with");
  assert.equal(await page.locator(".dk-web-card a").getAttribute("href"), SITES[1]);
  assert.equal(await page.locator(".dk-web-card a").textContent(), w.out);
  assert.equal(await page.locator(".dk-web-see").count(), 0, "no pane, nothing for Zirma to see");
  assert.deepEqual(await untidy(page), TIDY);
  await world.shot("card");
  await (await world.link(SITES[0])).click();
  await world.until(async () => world.opened.length === 1, "the link opens a tab of the user's browser");
  await page.locator(".dk-web-card").waitFor();
  assert.equal(await page.locator(".dk-web").count(), 1, "and nothing more is out");
  assert.deepEqual(world.broke, []);
});
