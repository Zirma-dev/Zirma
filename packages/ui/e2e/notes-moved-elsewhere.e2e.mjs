/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/notes-moved-elsewhere.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Two windows on one real node. In one a
 * page under another page is being written; in the other the page above it is renamed, moved or deleted. The words
 * being written are kept: the window goes with the page, the cursor staying in a half-typed word; words that were not
 * saved when their page closed are saved where the page is now, or are there when it is opened; and those of a deleted
 * page open again from the bottom line, to be kept as a new page, also when this window has yet to hear that it was
 * deleted. A new page made under a name another page had is not taken for that one: also not when both happened while
 * this window was away, whichever it hears of first, the rename or what is there now; and one named before the page
 * list has it is given that name. In Chinese and English, wide and at a phone's width. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, throwawayWorld } from "./browser.mjs";

const WORDS = {
  en: { plan: "Plan", renamed: "Plan B", look: "Look", shelf: "Shelf", first: "First line.", more: " Words typed while the page above is renamed", held: "Not saved, will retry: Look", stuck: "Not saved: Look", saved: "Saved: Look", see: "Look", keep: "Save mine as a new page", gone: "This page was deleted elsewhere; your changes are not saved yet.", copy: "Look (mine)", untitled: "Untitled", thought: "A thought for a page of its own.", second: "Another page says this.", meeting: "Meeting", draft: "Draft", trip: "Trip", named: "Shopping" },
  zh: { plan: "计划", renamed: "新计划", look: "看法", shelf: "书架", first: "第一行。", more: "上面那一页改名的时候接着写的这些字一个也不能少", held: "还没存上，稍后自动存：看法", stuck: "没存上：看法", saved: "存上了：看法", see: "看看", keep: "把我的另存一页", gone: "这一页在别处被删了，你的改动还没存。", copy: "看法（我的）", untitled: "无标题", thought: "一个想法，单独放一页。", second: "这一句是另一页的。", meeting: "会议", draft: "草稿", trip: "旅行", named: "买东西" },
};

/** The window written in, open at the page under the plan. `other`: a second window, open at the plan. */
async function twoWindows(t, name, locale, width = 1180) {
  const w = WORDS[locale];
  const browser = await chrome(t);
  const { dataDir, serve } = throwawayWorld(t, name);
  const root = join(dataDir, "Notes");
  mkdirSync(join(root, w.plan), { recursive: true });
  const notes = createNotesModule({ defaultRoot: root });
  const { home, base, op } = await serve({ modules: [notes] });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  writeFileSync(join(root, `${w.plan}.md`), `${w.first}\n`);
  writeFileSync(join(root, w.plan, `${w.look}.md`), `${w.first}\n`);
  writeFileSync(join(root, `${w.shelf}.md`), `${w.first}\n`);
  await notes.sync.run(home.world, {}, new AbortController().signal);
  const open = async (item, size) => {
    const phone = size < 600;
    const context = await browser.newContext({ viewport: { width: size, height: 790 }, isMobile: phone, hasTouch: phone, locale: locale === "en" ? "en-US" : "zh-CN" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    // What the home node tells of can be kept from the window for a while, as on a phone that slept (`away`).
    await page.addInitScript(() => {
      const kept = [];
      window.away = { on: false, back() { this.on = false; for (const tell of kept.splice(0)) tell(); } };
      const Stream = window.EventSource;
      window.EventSource = class extends Stream {
        constructor(...given) { super(...given); window.away.stream = this; }
        addEventListener(kind, listener) {
          super.addEventListener(kind, (event) => { if (window.away.on && kind === "core") kept.push(() => listener(event)); else listener(event); });
        }
      };
    });
    await page.goto(`${base}/#p=note.list&item=${encodeURIComponent(item)}`);
    await page.locator(".nt-doc").getByText(w.first).waitFor();
    return page;
  };
  const page = await open(`${w.plan}/${w.look}`, width);
  return {
    w, op, page, doc: page.locator(".nt-doc"), line: page.locator(".tell"), other: () => open(w.plan, 1180),
    read: (id) => { const file = join(root, `${id}.md`); return existsSync(file) ? readFileSync(file, "utf8") : null; },
    at: () => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("item"),
    /** The cursor at the end of the page's first line. */
    write: async () => { await page.locator(".nt-doc").getByText(w.first).click(); await page.keyboard.press("End"); },
    /** To a page by its address, as back and forward go: the editor closes, saved or not. */
    leave: async () => {
      await page.evaluate((hash) => { location.hash = hash; }, `p=note.list&item=${encodeURIComponent(w.shelf)}`);
      await page.locator(".nt-title").filter({ hasText: w.shelf }).waitFor();
    },
    shot: async (what) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `notes-moved-${what}-${locale}-${width}.png`) }); },
  };
}

async function until(what, done) {
  for (let tries = 0; !(await done()); tries++) {
    assert.ok(tries < 80, what);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

for (const [locale, width] of [["en", 1180], ["zh", 390]]) {
  test(`Notes (${locale}, ${width}px): a page being written goes with the page above it, renamed in another window, and loses no word`, async (t) => {
    const { w, op, page, doc, other, read, at, write, shot } = await twoWindows(t, "notes-moved-typing", locale, width);
    const second = await other();
    await write();
    await doc.evaluate((element) => { element.dataset.same = "yes"; });
    // The other window renames the page above, by its title, while words are being typed here.
    const typing = page.keyboard.type(w.more, { delay: 60 });
    await second.locator(".nt-title").fill(w.renamed);
    await second.locator(".nt-title").press("Enter");
    await typing;
    const moved = `${w.renamed}/${w.look}`;
    await until("the words are in the page's file, where it is now", () => read(moved)?.includes(`${w.first}${w.more}`));
    assert.equal(at(), moved, "the window is at the page's new address");
    assert.equal(read(`${w.plan}/${w.look}`), null, "nothing is written where the page was");
    assert.equal(await page.locator(".nt-banner[role=alert]").count(), 0);
    assert.equal(await page.locator(".tell").count(), 0);
    await shot("renamed");

    // It is the same editor, with the cursor still in the words and ⌘Z still theirs.
    assert.ok(await doc.evaluate((element) => element.dataset.same === "yes" && element.contains(document.activeElement)));
    await page.keyboard.type("!");
    await page.keyboard.press("ControlOrMeta+z");
    assert.doesNotMatch(await doc.textContent(), /!/);

    // The rename taken back in the other window: the page goes back, and what is typed next with it.
    const { result: entries } = await second.evaluate(async (id) => (await fetch("/api/queries/note.history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ input: { id } }) })).json(), w.renamed);
    await page.keyboard.type("?");
    await op("note.undo", { entry: entries.find((entry) => entry.kind === "rename").id });
    await until("saved where the page went back to", () => read(`${w.plan}/${w.look}`)?.includes("?"));
    await until("the window went back with it", () => at() === `${w.plan}/${w.look}`);
    assert.equal(read(moved), null);
  });

  test(`Notes (${locale}, ${width}px): a new page given the name another had before it was renamed elsewhere is not taken for it`, async (t) => {
    const { w, op, page, doc, read, at } = await twoWindows(t, "notes-moved-name", locale, width);
    const gone = page.locator(".nt-banner[role=alert]");
    const go = (item) => page.evaluate((hash) => { location.hash = hash; }, `p=note.list${item ? `&item=${encodeURIComponent(item)}` : ""}`);
    await op("note.create", { title: w.untitled });
    await go(w.untitled);
    await until("the page not named yet is open", async () => (await page.locator(".nt-title").inputValue().catch(() => "")) === w.untitled);
    await op("note.move", { id: w.untitled, title: w.renamed });
    await until("the window went with it", () => at() === w.renamed);

    // The list of pages comes late, so the new page is open before it is in it.
    await go(null);
    await page.locator(".nt-recent").waitFor();
    let late = () => {};
    const held = new Promise((resolve) => { late = resolve; });
    await page.route("**/api/state**", async (route) => { await held; await route.fallback().catch(() => {}); });
    await page.evaluate((words) => {
      const data = new DataTransfer();
      data.setData("text/plain", words);
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, w.thought);
    await until("a new page is open", () => at() !== null);
    await doc.getByText(w.thought).waitFor();
    // However late: a minute on, by this window's clock, the page drawn again is still there, and not said to be gone.
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 60_000; });
    await doc.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" And more.");
    await until("the words are saved in the new page", () => read(w.untitled)?.includes("And more."));
    assert.equal(at(), w.untitled, "the window stays at the new page");
    assert.ok(await doc.getByText(w.thought).isVisible());
    assert.equal(await gone.count(), 0);
    late();
    await doc.getByText(w.thought).waitFor();
    assert.equal(at(), w.untitled);
    assert.doesNotMatch(read(w.renamed), new RegExp(w.thought));

    // Made a moment ago, it is said to be gone as soon as the list says so.
    await page.unroute("**/api/state**");
    await op("note.create", { title: w.shelf });
    await op("note.delete", { id: w.untitled });
    await gone.waitFor();
    // Named after that, it is said not to have worked, and the title is as it was.
    await page.locator(".nt-title").fill(w.named);
    await page.locator(".nt-title").press("Enter");
    await page.locator(".tell").waitFor();
    assert.equal(await page.locator(".nt-title").inputValue(), w.untitled);
  });

  test(`Notes (${locale}, ${width}px): a new page named before the list has it is given the name, and stays open under it`, async (t) => {
    const { w, page, doc, read, at, shot } = await twoWindows(t, "notes-moved-title", locale, width);
    const title = page.locator(".nt-title");
    await page.evaluate(() => { location.hash = "p=note.list"; });
    await page.locator(".nt-recent").waitFor();
    // The list of pages comes late: the page is made, open and named before it is in it.
    let late = () => {};
    const held = new Promise((resolve) => { late = resolve; });
    await page.route("**/api/state**", async (route) => { await held; await route.fallback().catch(() => {}); });
    await page.evaluate((words) => {
      const data = new DataTransfer();
      data.setData("text/plain", words);
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, w.thought);
    await until("a new page is open", async () => at() === w.untitled && (await title.inputValue().catch(() => "")) === w.untitled);
    await doc.getByText(w.thought).waitFor();
    await title.fill(w.named);
    await title.press("Enter");
    await until("the page's file has the name", () => read(w.named)?.includes(w.thought));
    assert.equal(read(w.untitled), null, "nothing is left under the name it was made with");
    await until("the window is at the page's new address", () => at() === w.named);
    await shot("named");

    // The list comes: the page is still there, under its name.
    late();
    await page.locator(".nt-side, .nt-doc").getByText(w.named).first().waitFor({ state: "attached" });
    await doc.getByText(w.thought).waitFor();
    assert.equal(await title.inputValue(), w.named);
    assert.equal(at(), w.named);
    assert.equal(await page.locator(".nt-banner[role=alert]").count(), 0);
  });

  test(`Notes (${locale}, ${width}px): a page renamed while the window was away, its name given to a new one: what is typed is saved in the page it is typed on`, async (t) => {
    const { w, op, page, doc, read, at } = await twoWindows(t, "notes-moved-away", locale, width);
    const title = () => page.locator(".nt-title").inputValue();
    const type = async (words) => { await doc.getByText(w.thought).first().click(); await page.keyboard.press("End"); await page.keyboard.type(words); };
    const away = async (from, to) => {
      await op("note.create", { title: from, body: `${w.thought}\n` });
      await page.evaluate((hash) => { location.hash = hash; }, `p=note.list&item=${encodeURIComponent(from)}`);
      await until("the page is open", async () => await title().catch(() => "") === from && await doc.getByText(w.thought).count() === 1);
      await page.evaluate(() => { window.away.on = true; });
      await op("note.move", { id: from, title: to });
      await op("note.create", { title: from, body: `${w.thought}\n\n${w.second}\n` });
    };

    // The rename is heard of first: the window goes with its page, though another page has the old name.
    await away(w.untitled, w.meeting);
    await page.evaluate(() => window.away.back());
    await until("the window went with its page", async () => at() === w.meeting && await title() === w.meeting);
    await type(" 1111");
    await until("the words are in it", () => read(w.meeting).includes(`${w.thought} 1111`));
    assert.doesNotMatch(read(w.untitled), /1111/);
    assert.equal(await doc.getByText(w.second).count(), 0);

    // What is there now is read first (the stream dropped and is not back yet): the page stays, what is typed is saved
    // in it wherever it is, and the window goes with it once the rename is heard of.
    await away(w.draft, w.trip);
    await page.evaluate(() => window.away.stream.dispatchEvent(new Event("error")));
    await page.waitForTimeout(600);
    await type(" 2222");
    await until("the words are in the page they were typed on", () => read(w.trip).includes(`${w.thought} 2222`));
    assert.equal(await doc.getByText(w.second).count(), 0);
    await page.evaluate(() => window.away.back());
    await until("the window goes with it", async () => at() === w.trip && await title() === w.trip);
    await type(" 3333");
    await until("so are those typed after it", () => /2222/.test(read(w.trip)) && /3333/.test(read(w.trip)));
    assert.doesNotMatch(read(w.draft), /2222|3333/);

    // Not renamed but deleted, and another made with its name: that one is shown, and typed in.
    await op("note.delete", { id: w.trip });
    await op("note.create", { title: w.trip, body: `${w.thought}\n\n${w.second}\n` });
    await doc.getByText(w.second).waitFor();
    await type(" 4444");
    await until("the words are in the page shown", () => read(w.trip).includes(`${w.thought} 4444`));
    assert.doesNotMatch(read(w.trip), /2222/);
    assert.equal(await page.locator(".nt-banner[role=alert]").count(), 0);
  });

  test(`Notes (${locale}, ${width}px): words waiting while their page is renamed elsewhere are saved in it, not in the new page with its old name`, async (t) => {
    const { w, op, page, doc, read, at } = await twoWindows(t, "notes-moved-waiting", locale, width);
    let down = true;
    await page.route("**/api/notes/save", (route) => (down ? route.abort() : route.fallback()));
    const open = async (id) => {
      await page.evaluate((hash) => { location.hash = hash; }, `p=note.list&item=${encodeURIComponent(id)}`);
      await until(`${id} is open`, async () => await page.locator(".nt-title").inputValue().catch(() => "") === id && await doc.getByText(w.thought).count() === 1);
    };
    const same = `${w.thought}\n`;
    const waiting = async (from, words) => {
      down = true;
      await page.evaluate(() => window.away.back());
      await op("note.create", { title: from, body: same });
      await open(from);
      await doc.getByText(w.thought).click();
      await page.keyboard.press("End");
      await page.keyboard.type(words);
      await page.waitForTimeout(900);
      await page.evaluate(() => { window.away.on = true; });
    };

    // Still open, the save getting through before the rename is heard of; both pages say the same, so only which page
    // is meant tells them apart.
    await waiting(w.untitled, " 1111");
    await op("note.move", { id: w.untitled, title: w.meeting });
    await op("note.create", { title: w.untitled, body: same });
    down = false;
    await page.keyboard.type("2");
    await until("saved in the page they were written on", () => read(w.meeting).includes(`${w.thought} 11112`));
    assert.doesNotMatch(read(w.untitled), /1111/);
    await page.evaluate(() => window.away.back());
    await until("the window went with it", () => at() === w.meeting);
    assert.equal(await page.locator(".nt-banner[role=alert]").count(), 0);

    // Closed with the words held, and the new page opened before the rename is heard of: they are not put in it.
    await waiting(w.draft, " 3333");
    await page.evaluate((hash) => { location.hash = hash; }, `p=note.list&item=${encodeURIComponent(w.shelf)}`);
    await page.locator(".nt-title").filter({ hasText: w.shelf }).waitFor();
    await op("note.move", { id: w.draft, title: w.trip });
    await op("note.create", { title: w.draft, body: same });
    down = false;
    await open(w.draft);
    assert.doesNotMatch(await doc.innerText(), /3333/);
    await page.evaluate(() => window.away.back());
    await until("saved where they were written", () => read(w.trip).includes(`${w.thought} 3333`));
    assert.doesNotMatch(read(w.draft), /3333/);
    assert.equal(at(), w.draft);
  });

  test(`Notes (${locale}, ${width}px): words not saved when their page closed follow it when the page above is moved elsewhere`, async (t) => {
    const { w, op, page, doc, line, read, at, write, leave, shot } = await twoWindows(t, "notes-moved-held", locale, width);
    // This window's saves do not get through for a while.
    let down = true;
    await page.route("**/api/notes/save", (route) => (down ? route.abort() : route.fallback()));
    await write();
    await page.keyboard.type(w.more);
    await leave();
    await line.filter({ hasText: w.held }).waitFor();
    // Moved elsewhere meanwhile: the bottom line leads to where the page is now, and the words are in it.
    await op("note.move", { id: w.plan, parent: w.shelf });
    await line.getByRole("button", { name: w.see, exact: true }).click();
    const moved = `${w.shelf}/${w.plan}/${w.look}`;
    await doc.getByText(`${w.first}${w.more}`).waitFor();
    assert.equal(at(), moved);
    await shot("opened");

    // Closed again, still not saved, and renamed back at the top: saved there without being opened.
    await leave();
    await line.filter({ hasText: w.held }).waitFor();
    down = false;
    await op("note.move", { id: `${w.shelf}/${w.plan}`, title: w.renamed, parent: null });
    await until("saved where the page is now", () => read(`${w.renamed}/${w.look}`)?.includes(`${w.first}${w.more}`));
    await line.filter({ hasText: w.saved }).waitFor();
    assert.equal(read(moved), null);
  });

  test(`Notes (${locale}, ${width}px): words of a page deleted elsewhere open again from the bottom line, to be kept as a new page`, async (t) => {
    const { w, op, page, doc, line, read, write, leave, shot } = await twoWindows(t, "notes-moved-deleted", locale, width);
    let down = true;
    await page.route("**/api/notes/save", (route) => (down ? route.abort() : route.fallback()));
    await write();
    await page.keyboard.type(w.more);
    await op("note.delete", { id: w.plan });
    await leave();
    down = false;
    // Said where the user is, whether it was the network or the page being gone that stopped the save.
    await line.filter({ hasText: w.stuck }).waitFor();
    await line.getByRole("button", { name: w.see, exact: true }).click();
    await doc.getByText(`${w.first}${w.more}`).waitFor();
    const banner = page.locator(".nt-banner[role=alert]").filter({ hasText: w.gone });
    await banner.waitFor();
    await shot("deleted");
    await banner.getByRole("button", { name: w.keep }).click();
    await until("kept as a new page", () => read(w.copy)?.includes(`${w.first}${w.more}`));
    await page.locator(".nt-title").filter({ hasText: w.copy }).waitFor();
    // Nothing is held any more: the window may go without asking.
    assert.equal(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), false);
  });

  test(`Notes (${locale}, ${width}px): a deleted page opened from the bottom line before this window has heard it is gone shows its words once it has`, async (t) => {
    const { w, op, page, doc, line, read, write, leave, shot } = await twoWindows(t, "notes-moved-deleted-late", locale, width);
    let down = true;
    await page.route("**/api/notes/save", (route) => (down ? route.abort() : route.fallback()));
    await write();
    await page.keyboard.type(w.more);
    let go;
    const held = new Promise((resolve) => { go = resolve; });
    await page.route("**/api/state**", async (route) => { await held; await route.fallback().catch(() => {}); });
    await op("note.delete", { id: w.plan });
    await leave();
    await line.getByRole("button", { name: w.see, exact: true }).click();
    // Still in this window's list, so it is asked for, and it is not there.
    await page.locator(".nt-doc-wrap .read-failed").waitFor();
    assert.equal(await doc.count(), 0);
    down = false;
    go();
    await doc.getByText(`${w.first}${w.more}`).waitFor();
    const banner = page.locator(".nt-banner[role=alert]").filter({ hasText: w.gone });
    await banner.waitFor();
    await shot("deleted-late");
    await banner.getByRole("button", { name: w.keep }).click();
    await until("kept as a new page", () => read(w.copy)?.includes(`${w.first}${w.more}`));
  });
}
