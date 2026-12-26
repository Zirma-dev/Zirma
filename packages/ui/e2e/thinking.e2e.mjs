/** After building the UI, run `node packages/ui/e2e/thinking.e2e.mjs` with Chrome installed (SHOTS=<dir> to keep
 * screenshots). What the model thought, as one line that opens (docs/design/thinking.md §4): in a development session
 * one line a thought that took a second or more, in order among the steps (and inside their fold when they are
 * many); on the Chats page and in the panel one line a turn, over the reply, for all of them. Shut, open, being written and with no words; the words as plain text;
 * the line at the top while its words scroll by. In Chinese and English, wide and narrow; nothing lies over anything
 * else and nothing runs off the side. The panel's turn goes through a real node, from an engine that thinks. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { createHttpServer, openHome } from "@zirma/server";
import { chrome, withoutNode } from "./browser.mjs";

const date = "2026-01-01T10:00:00Z";
const lines = (n, line) => Array.from({ length: n }, (_, index) => line(index + 1)).join("\n");
/** A long thought. It copies out a link and some Markdown, which must stay words. */
const long = (zh) => `${zh ? "先看请求有没有回来。见 https://example.com/sign-in 和 [文档](https://example.com/docs)，**不是粗体**。" : "First: did the request come back? See https://example.com/sign-in and [the docs](https://example.com/docs), **not bold**."}\n\n${lines(80, (n) => zh ? `第 ${n} 行：再想一步，看 useSession 等的是哪个请求。` : `Line ${n}: one more step, which request does useSession wait on.`)}`;
const short = (zh) => zh ? "循环在第 41 行，没有超时。先跑测试。" : "The loop is on line 41, no timeout. Run the tests first.";
const run = (id, zh, extra = {}) => ({
  id, requestId: id, conversationId: "work", goal: zh ? "登录页一直转圈，查一下原因" : "The sign-in page loops, find out why", profile: "dev", state: "succeeded",
  createdAt: date, updatedAt: date, attempt: 1, leaseOwner: null, leaseUntil: null, cancelRequested: false,
  outcome: { status: "completed", reply: zh ? "转圈是因为等 token 的循环没有上限。我加了 10 秒的上限。" : "It looped because the wait for a token had no limit. I added a 10 second limit.", receipts: [] },
  request: null, context: null, automationId: null, ...extra,
});
let seq = 0;
const event = (runId, kind, payload) => ({ seq: ++seq, id: `e${seq}`, at: date, kind, subject: null, runId, actor: null, payload });
const step = (runId, id, payload) => event(runId, "run.step", { step: id, status: "done", ...payload });
const thought = (runId, number, ms, text, cut) => event(runId, "run.thought", { thought: number, ms, ...(text ? { text } : {}), ...(cut ? { cut } : {}) });
/** A thought with no words from a moment ago (the model gave none), not one whose words were kept their days and dropped. */
const wordless = (runId, number, ms) => ({ ...thought(runId, number, ms), at: new Date().toISOString() });
const read = (runId, id, zh) => step(runId, id, { tool: "read", label: zh ? "读文件" : "Read", about: `src/sign-in/${id}.ts` });
const command = (runId, id) => step(runId, id, { tool: "bash", kind: "command", label: "bash", about: "npm test -- auth", exit: 0, ms: 4200, output: lines(60, (n) => `ok ${n} - sign-in case ${n}`) });

/** Where things are in the turns: the list's own height, and each asked-for thing's top and bottom from its top. */
const places = (page, selectors) => page.evaluate((wanted) => {
  const turns = document.querySelector(".turns").getBoundingClientRect();
  const at = (selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? { top: box.top - turns.top, bottom: box.bottom - turns.top } : null; };
  return { height: turns.height, ...Object.fromEntries(Object.entries(wanted).map(([name, selector]) => [name, at(selector)])) };
}, selectors);
/** Scrolls the turns so that the middle of what a selector finds is at the middle of the list. */
const toMiddleOf = (page, selector) => page.evaluate((wanted) => {
  const turns = document.querySelector(".turns"), box = document.querySelector(wanted).getBoundingClientRect(), frame = turns.getBoundingClientRect();
  turns.scrollTop += box.top + box.height / 2 - (frame.top + frame.height / 2);
}, selector);
/** With the turns at their top: nothing runs off the side, and no line of a turn lies over the next (the lines of the
 * steps, the parts of a thought's head, a thought's line and the reply under it). */
async function laidOut(page, scope = ".turns") {
  const found = await page.evaluate((within) => {
    const turns = document.querySelector(within);
    turns.scrollTop = 0;
    const problems = [];
    if (turns.scrollWidth > turns.clientWidth + 1) problems.push(`the turns are ${turns.scrollWidth} wide in ${turns.clientWidth}`);
    const boxes = (nodes) => [...nodes].map((node) => ({ node, box: node.getBoundingClientRect() })).filter(({ box }) => box.width > 0 && box.height > 0);
    const named = (node) => `${node.tagName.toLowerCase()}.${node.className} "${(node.textContent ?? "").trim().slice(0, 24)}"`;
    const apart = (group, across) => {
      for (let index = 1; index < group.length; index++) {
        const before = group[index - 1], after = group[index];
        const over = across ? after.box.left < before.box.right - 0.5 : after.box.top < before.box.bottom - 0.5;
        if (over) problems.push(`${named(after.node)} lies over ${named(before.node)}`);
      }
    };
    for (const list of turns.querySelectorAll(".steps")) apart(boxes(list.children), false);
    for (const head of turns.querySelectorAll(".thought > summary, p.thought, .working")) apart(boxes(head.children), true);
    for (const reply of turns.querySelectorAll(".reply")) apart(boxes(reply.children), false);
    const right = turns.getBoundingClientRect().right;
    for (const { node, box } of boxes(turns.querySelectorAll(".thought, .thought-words, .steps > li"))) if (box.right > right + 0.5) problems.push(`${named(node)} runs off the side`);
    return problems;
  }, scope);
  assert.deepEqual(found, []);
}

const project = { id: "app", name: "App", createdAt: date, trustedAt: date, path: "/sample/app" };
const session = (zh, extra = {}) => ({ id: "work", title: zh ? "登录页转圈" : "Sign-in loop", projectId: project.id, mode: "edits", model: null, thinking: null,
  base: "abc", archivedAt: null, createdAt: date, updatedAt: date, busy: 0, attention: 0, lastGoal: null, ...extra });
const chat = (zh) => ({ id: "work", title: zh ? "登录页转圈" : "Sign-in loop", createdAt: date, updatedAt: date, archivedAt: null, busy: 0, attention: 0, model: null, thinking: null,
  lastGoal: null, projectId: null, mode: null, base: null });
/** A development session's page with no node behind it; `detail()` answers for the conversation, `events()` for the stream. */
async function codePage(page, locale, conversation, detail, events) {
  await withoutNode(page, { protocol: 1, cursor: 0, modules: {}, views: {}, areas: [], receipts: {}, conversations: [conversation], projects: [project],
    settings: { locale, firstRunAt: date }, devAccess: "allowed", proposals: [], automations: [], runs: [], notices: [] });
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (value) => route.fulfill({ json: value });
    if (pathname === "/api/models") return json({ models: [] });
    if (pathname === "/api/events" && events) return route.fulfill({ status: 200, contentType: "text/event-stream", body: events() });
    if (pathname === "/api/conversations/work") return json({ conversation, receipts: {}, nextCursor: null, ...detail() });
    if (pathname.endsWith("/changes")) return json({ files: [], suggested: [], base: "abc", branch: "fix/sign-in" });
    if (pathname.endsWith("/branch")) return json({ branch: "fix/sign-in", main: "main", ahead: 0, upstream: true, remote: true, publish: null });
    if (pathname.endsWith("/pr")) return json({ pr: null });
    if (pathname.endsWith("/processes")) return json({ processes: [] });
    return route.fallback();
  });
  await page.goto("https://zirma.test/#p=core.dev&s=work");
}

for (const locale of ["en", "zh"]) for (const width of [1280, 420]) {
  const zh = locale === "zh";
  const newPage = async (t) => {
    const browser = await chrome(t);
    const page = await browser.newPage({ locale: zh ? "zh-CN" : "en-US", serviceWorkers: "block", viewport: { width, height: 760 } });
    page.setDefaultTimeout(6000);
    return page;
  };
  const shots = (page, place) => async (name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `thinking-${place}-${locale}-${width}-${name}.png`) }); };

  test(`Code (${locale}, ${width}): one line a thought among the steps; shut, open, with no words; its line stays at the top`, async (t) => {
    const page = await newPage(t), shot = shots(page, "code");
    const activity = {
      // Two of its thoughts took under a second (one sentence before a step, and one with no words): they have no line.
      r1: [thought("r1", 1, 12_000, long(zh), 3200), read("r1", "form", zh), read("r1", "session", zh), thought("r1", 2, 3400, short(zh)), thought("r1", 3, 600, zh ? "现在跑测试。" : "Now run the tests."), command("r1", "test"), wordless("r1", 4, 5200), wordless("r1", 5, 200), read("r1", "again", zh)],
      // Seven steps fold under one line; the two thoughts among them go in with them and are not counted.
      r2: [thought("r2", 1, 61_000, long(zh)), ...Array.from({ length: 4 }, (_, index) => read("r2", `part-${index}`, zh)), thought("r2", 2, 2000, short(zh)), ...Array.from({ length: 3 }, (_, index) => read("r2", `more-${index}`, zh))],
    };
    await codePage(page, locale, session(zh), () => ({ runs: [run("r1", zh), run("r2", zh)], activity }));
    const first = page.locator("#run-r1");
    await first.locator(".thought").first().waitFor();

    // In order, each that took a second or more on a line of its own; all shut; the one with no words is a line that is not a control.
    assert.deepEqual(await first.locator(".steps > li").evaluateAll((all) => all.map((li) => li.querySelector(".thought")?.tagName ?? "step")), ["DETAILS", "step", "step", "DETAILS", "step", "P", "step"]);
    assert.deepEqual((await first.locator(".thought").allTextContents()).map((text) => text.trim()), zh ? ["想了 12 秒", "想了 3.4 秒", "想了 5.2 秒"] : ["Thought for 12s", "Thought for 3.4s", "Thought for 5.2s"]);
    assert.equal(await page.locator(".thought[open], .thought-words").count(), 0, "all shut");
    const mute = first.locator("p.thought");
    assert.match(await mute.getAttribute("title"), zh ? /没有交出思考的文字/ : /gave no words/);
    assert.equal(await mute.locator("svg").count(), 0, "no arrow on a thought that does not open");
    await mute.click();
    assert.equal(await page.locator(".thought-words").count(), 0);
    await laidOut(page);
    await shot("shut");

    // Open: the words as they came, a size under the reply; a link and Markdown in them stay words; what was not kept is said first.
    await first.locator(".thought > summary").first().click();
    const words = first.locator(".thought[open] .thought-words");
    assert.equal(await words.count(), 1, "only the one that was pressed");
    assert.ok((await words.textContent()).endsWith(long(zh)), "the words, whole");
    assert.equal(await words.locator("a, strong, em, code").count(), 0, "plain text: nothing in it is a link or Markdown");
    assert.match(await words.locator(".thought-cut").textContent(), zh ? /前面还有 3,200 字没留/ : /3,200 earlier characters were not kept/);
    assert.equal(await words.evaluate((el) => getComputedStyle(el).fontSize), "13px");
    assert.equal(await words.evaluate((el) => getComputedStyle(el).whiteSpace), "pre-wrap");
    await laidOut(page);
    await shot("open");
    if (process.env.SHOTS) { await page.emulateMedia({ colorScheme: "dark" }); await shot("open-dark"); await page.emulateMedia({ colorScheme: "light" }); }

    // In the middle of its words, the line is at the top; shut from there, it is still in view.
    await toMiddleOf(page, "#run-r1 .thought[open] .thought-words");
    let at = await places(page, { head: "#run-r1 .thought[open] > summary", words: "#run-r1 .thought[open] .thought-words" });
    assert.ok(at.words.top < -200, "the words began well above");
    assert.ok(Math.abs(at.head.top) < 1, `the thought's line is at the top (${at.head.top})`);
    await shot("in-words");
    await first.locator(".thought[open] > summary").click();
    assert.equal(await page.locator(".thought[open]").count(), 0);
    at = await places(page, { head: "#run-r1 .thought > summary" });
    assert.ok(at.head.top >= 0 && at.head.bottom <= at.height, `the shut thought is in view (${at.head.top})`);

    // Many steps: the fold counts the steps alone, and holds the thoughts; open, a thought's line stops under the steps' line.
    const second = page.locator("#run-r2"), fold = second.locator(".steps-fold");
    assert.match((await fold.locator("> summary").textContent()).trim(), zh ? /^7 步$/ : /^7 steps$/);
    assert.equal(await second.locator(".thought").count(), 0, "folded away with the steps");
    await fold.locator("> summary").click();
    assert.equal(await second.locator(".steps > li").count(), 9);
    assert.match((await second.locator(".thought").first().textContent()).trim(), zh ? /^想了 1 分 1 秒$/ : /^Thought for 1m 1s$/);
    await second.locator(".thought > summary").first().click();
    await toMiddleOf(page, "#run-r2 .thought[open] .thought-words");
    at = await places(page, { steps: "#run-r2 .steps-fold > summary", head: "#run-r2 .thought[open] > summary" });
    assert.ok(Math.abs(at.steps.top) < 1, `the steps' line is at the top (${at.steps.top})`);
    assert.ok(Math.abs(at.head.top - at.steps.bottom) < 1, `the thought's line is right under it (${at.head.top} after ${at.steps.bottom})`);
    await shot("in-fold");
  });

  test(`Code (${locale}, ${width}): a thought being written is the line "Thinking", which opens; recorded, the same line says how long, still open`, async (t) => {
    const page = await newPage(t), shot = shots(page, "code-live");
    const began = new Date(Date.now() - 5000).toISOString();
    const working = run("r1", zh, { state: "running", outcome: null, createdAt: began, updatedAt: began });
    const activity = [thought("r1", 1, 4100, short(zh)), read("r1", "session", zh)];
    const live = (update) => `event: live\ndata: ${JSON.stringify({ runId: "r1", conversationId: "work", ...update })}\n\n`;
    const begun = zh ? "上限现在是一个常量。能配置的话，放在哪？" : "The limit is a constant today. Where should a setting go?";
    const more = zh ? "\n别的设置都从 config.ts 读，照着放一项。" : "\nThe other settings are read from config.ts, so add one there.";
    // The stream as a device hears it: it connects again every moment here, and is told the whole thought each time.
    let stream = [live({ doing: { kind: "thinking" } })];
    await codePage(page, locale, session(zh, { busy: 1 }), () => ({ runs: [working], activity: { r1: activity } }), () => `retry: 150\n\n${stream.join("")}`);
    const steps = page.locator(".steps > li");
    await steps.nth(1).waitFor();

    // Nothing of the thought yet: the working line says so, as before.
    await page.locator(".working").waitFor();
    assert.equal((await page.locator(".working-label").textContent()).trim(), zh ? "在想" : "Thinking");
    assert.equal(await steps.count(), 2);

    // Its first words: for a second nothing changes, since a thought that short gets no line. Then the line is the
    // last of what the turn did, in the working line's place, shut.
    const heard = Date.now();
    stream = [...stream, live({ thinking: { thought: 2, text: begun } })];
    const line = steps.nth(2).locator(".thought");
    await line.waitFor();
    assert.ok(Date.now() - heard >= 950, "it waited a second for its line");
    assert.equal((await line.locator(".working-label").textContent()).trim(), zh ? "在想" : "Thinking");
    assert.match(await line.locator(".elapsed").textContent(), /^\d+s$/);
    assert.equal(await page.locator(".working").count(), 0, "one line says it, not two");
    assert.equal(await page.locator(".thought[open]").count(), 0, "shut while it is written too");
    await laidOut(page);
    await shot("shut");

    // Opened: its words, and more of them as they come.
    await line.locator("> summary").click();
    assert.equal(await line.locator(".thought-words").textContent(), begun);
    stream = [live({ doing: { kind: "thinking" } }), live({ thinking: { thought: 2, text: begun + more } })];
    await page.waitForFunction((text) => document.querySelector(".steps > li:nth-child(3) .thought-words")?.textContent === text, begun + more);
    assert.equal(await line.evaluate((el) => el.open), true);
    await laidOut(page);
    await shot("open");
    if (process.env.SHOTS) { await page.emulateMedia({ colorScheme: "dark" }); await shot("open-dark"); await page.emulateMedia({ colorScheme: "light" }); }

    // Recorded: the same line, in the same place and still open, now says how long; the working line is back for what comes next.
    activity.push(thought("r1", 2, 12_300, begun + more));
    stream = [...stream, `id: ${seq}\nevent: core\ndata: ${JSON.stringify(activity.at(-1))}\n\n`];
    await page.waitForFunction((label) => document.querySelector(".steps > li:nth-child(3) .thought > summary")?.textContent.trim() === label, zh ? "想了 12 秒" : "Thought for 12s");
    assert.equal(await steps.count(), 3);
    assert.equal(await line.evaluate((el) => el.open), true, "what was open stays open");
    assert.equal(await line.locator(".thought-words").textContent(), begun + more);
    assert.equal(await line.locator(".working-label, .elapsed").count(), 0);
    await page.locator(".working").waitFor();
    await laidOut(page);
    await shot("recorded");
  });

  test(`Chats (${locale}, ${width}): one line a turn over the reply, for all the turn thought; none for a turn that did not think`, async (t) => {
    const page = await newPage(t), shot = shots(page, "chat");
    const conversation = chat(zh);
    const activity = {
      // The third took under a second: a chat's line counts it all the same.
      r1: [thought("r1", 1, 12_000, long(zh)), read("r1", "calendar", zh), thought("r1", 2, 9000, short(zh)), thought("r1", 3, 300)],
      r2: [read("r2", "calendar", zh)],
      r3: [thought("r3", 1, 5200)],
    };
    await withoutNode(page, { protocol: 1, cursor: 0, modules: {}, views: {}, areas: [], receipts: {}, conversations: [conversation], projects: [],
      settings: { locale, firstRunAt: date, pages: { order: [] } }, proposals: [], automations: [], runs: [], notices: [] });
    await page.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/models") return route.fulfill({ json: { models: [] } });
      if (pathname === "/api/conversations/work") return route.fulfill({ json: { conversation, runs: ["r1", "r2", "r3"].map((id) => run(id, zh, { profile: "chat" })), activity, receipts: {}, nextCursor: null } });
      return route.fallback();
    });
    await page.goto("https://zirma.test/#p=core.chat&c=work");
    // Narrow, the page is the list first: tap in.
    if (width < 600) await page.locator(".chats > .ch-list .ch-row").first().click();
    const first = page.locator("#run-r1");
    await first.locator(".thought").waitFor();

    // One line for the turn's three thoughts, over the reply, shut; steps are not listed here.
    assert.equal(await page.locator(".steps, .steps-fold").count(), 0, "an everyday chat does not list its steps");
    assert.equal(await first.locator(".thought").count(), 1);
    assert.equal((await first.locator(".thought").textContent()).trim(), zh ? "想了 21 秒" : "Thought for 21s");
    assert.equal(await page.locator(".thought[open], .thought-words").count(), 0);
    const over = await first.evaluate((turn) => turn.querySelector(".thought").getBoundingClientRect().bottom <= turn.querySelector(".reply-text").getBoundingClientRect().top + 0.5);
    assert.ok(over, "the line is over the reply");
    assert.equal(await page.locator("#run-r2 .thought").count(), 0, "a turn that did not think has no line");
    const mute = page.locator("#run-r3 p.thought");
    assert.equal((await mute.textContent()).trim(), zh ? "想了 5.2 秒" : "Thought for 5.2s");
    assert.match(await mute.getAttribute("title"), zh ? /思考的文字只留 30 天/ : /kept for 30 days/, "an old one: its words were dropped");
    await laidOut(page);
    await shot("shut");

    // Open: the thoughts that have words, in order, a line apart; the line stops just under the list's edge.
    await first.locator(".thought > summary").click();
    assert.deepEqual(await first.locator(".thought-words").allTextContents(), [long(zh), short(zh)]);
    assert.equal(await first.locator(".thought-words a, .thought-words strong").count(), 0);
    const gap = await first.locator(".thought-words").evaluateAll(([one, two]) => two.getBoundingClientRect().top - one.getBoundingClientRect().bottom);
    assert.ok(gap >= 16, `a blank line between two thoughts (${gap})`);
    assert.ok(!(await page.locator("#run-r1 .reply-text").textContent()).includes(short(zh)), "the reply has none of it");
    await laidOut(page);
    await shot("open");
    if (process.env.SHOTS) { await page.emulateMedia({ colorScheme: "dark" }); await shot("open-dark"); await page.emulateMedia({ colorScheme: "light" }); }
    await toMiddleOf(page, "#run-r1 .thought-words");
    const at = await places(page, { head: "#run-r1 .thought[open] > summary", words: "#run-r1 .thought-words" });
    assert.ok(at.words.top < -200, "the words began well above");
    assert.ok(Math.abs(at.head.top - 6) < 1, `the line stops just under the list's edge (${at.head.top})`);
    await shot("in-words");
  });

  // The panel beside a page (wide: a phone has no panel beside anything, and its chat is the Chats page above).
  if (width > 600) test(`The panel (${locale}, ${width}): a turn's thinking through a real node: "Thinking" opens as it is written, then says how long`, async (t) => {
    const browser = await chrome(t);
    const dataDir = mkdtempSync(join(tmpdir(), "zirma-thinking-test-"));
    const begun = zh ? "要看下周三下午的日程。" : "Look at Wednesday afternoon.";
    const whole = `${begun}${zh ? "\n两点到三点有组会，四点有一个电话。" : "\nA group meeting from two to three and a call at four."}`;
    const reply = zh ? "周三下午只有三点到四点空着。" : "Only three to four is free on Wednesday afternoon.";
    // An engine that thinks: it says the thought so far, waits to be told to go on, then says it ended.
    let goOn = () => {};
    const wait = () => new Promise((resolve) => { goOn = resolve; });
    const home = openHome({ dataDir, modules: [createNotesModule({ defaultRoot: join(dataDir, "Notes") })], engine: { submit: async (request) => {
      request.onThinking?.(begun);
      await wait();
      request.onThinking?.(whole);
      await wait();
      request.onThought?.({ text: whole, ms: 12_300 });
      return { reply };
    } } });
    const uiDir = process.env.ZIRMA_UI_DIR ?? fileURLToPath(new URL("../dist", import.meta.url));
    const server = createHttpServer(home, { port: 0, uiDir });
    t.after(async () => {
      goOn(); await new Promise((resolve) => setTimeout(resolve, 20)); goOn();
      server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => server.close(resolve));
      home.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const page = await browser.newPage({ viewport: { width, height: 760 }, locale: zh ? "zh-CN" : "en-US" });
    page.setDefaultTimeout(8000);
    const shot = shots(page, "panel");
    await page.goto(`http://127.0.0.1:${server.address().port}/#p=note.list`);
    await page.locator("main.page > .ask .ask-form [role=combobox]").waitFor();
    await page.keyboard.press("Meta+.");
    const panel = page.locator(".zirma");
    const composer = panel.locator(".composer textarea");
    await composer.waitFor();
    await page.waitForFunction(() => !document.querySelector(".workspace")?.dataset.moving);
    await composer.fill(zh ? "下周三下午能空出两小时吗" : "Can I free two hours on Wednesday afternoon");
    await composer.press("Enter");

    // Being written: the line says so and opens; its words are the thought so far, and then more.
    const line = panel.locator(".turn .thought");
    await line.waitFor();
    assert.equal((await line.locator(".working-label").textContent()).trim(), zh ? "在想" : "Thinking");
    assert.equal(await panel.locator(".turn .working").count(), 0, "one line says it, not two");
    assert.equal(await line.evaluate((el) => el.open), false);
    await line.locator("> summary").click();
    assert.equal(await line.locator(".thought-words").textContent(), begun);
    await laidOut(page, ".zirma .turns");
    await shot("writing");
    goOn();
    await page.waitForFunction((text) => document.querySelector(".zirma .turn .thought-words")?.textContent === text, whole);

    // Ended and recorded: one line for the turn, still open, over the reply; the reply has none of the thought.
    goOn();
    await panel.locator(".turn .reply-text:not(.live)").waitFor();
    await page.waitForFunction((label) => document.querySelector(".zirma .turn .thought > summary")?.textContent.trim() === label, zh ? "想了 12 秒" : "Thought for 12s");
    assert.equal(await panel.locator(".turn .thought").count(), 1);
    assert.equal(await line.evaluate((el) => el.open), true, "what was open stays open");
    assert.equal(await line.locator(".thought-words").textContent(), whole);
    assert.equal((await panel.locator(".turn .reply-text").textContent()).trim(), reply);
    assert.equal(await panel.locator(".steps, .steps-fold").count(), 0);
    await laidOut(page, ".zirma .turns");
    await shot("recorded");
  });
}
