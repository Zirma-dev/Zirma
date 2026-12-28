/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/chat-sent.e2e.mjs
 * (ZIRMA_UI_DIR=<folder> tests a build made elsewhere; SHOTS=<folder> keeps screenshots). On a slow network a new chat's
 * first message shows the moment it is sent, with the box emptied and a working line: "Sending" until the home node
 * answers, "Thinking" until the turn has loaded, then the turn itself, once. A message the node refuses goes back in
 * the box. One the node could not be reached for goes back too, and sent again untouched it is the same request
 * (docs/design/send-once.md §3.5). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, withoutNode } from "./browser.mjs";

const at = new Date().toISOString();
const conversation = { id: "c1", title: "Black Friday", createdAt: at, updatedAt: at, archivedAt: null, model: null, thinking: null, busy: 1, attention: 0, lastGoal: "", projectId: null, mode: null, base: null };
const run = (goal) => ({
  id: "r1", requestId: "r1", conversationId: "c1", goal, profile: "chat", state: "running", createdAt: at, updatedAt: at, attempt: 1,
  leaseOwner: null, leaseUntil: null, cancelRequested: false, outcome: null, request: null, context: null, automationId: null,
});
/** A gate a stubbed request waits at, opened by the test. */
const gate = () => { let open; const shut = new Promise((resolve) => { open = resolve; }); return { shut, open }; };

for (const locale of ["zh", "en"]) {
  test(`Chats: a new chat's first message shows at once on a slow network (${locale})`, async (t) => {
    const zh = locale === "zh";
    const words = zh ? "帮我看看黑五有什么值得一定要买的" : "What Black Friday deals are worth it?";
    const browser = await chrome(t);
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    page.setDefaultTimeout(5000);
    const state = {
      protocol: 1, cursor: 0, areas: [], receipts: {}, conversations: [], projects: [], proposals: [],
      settings: { locale, pages: { order: [] } }, automations: [], runs: [], notices: [], views: {}, modules: {},
    };
    let refuse = false;
    const sent = gate(), loaded = gate();
    await withoutNode(page, state);
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/runs" && request.method() === "POST") {
        if (refuse) return route.fulfill({ status: 503, json: { error: zh ? "家里的节点没回应" : "The home node did not answer" } });
        await sent.shut;
        return route.fulfill({ status: 202, json: { run: run(request.postDataJSON().goal) } });
      }
      if (pathname === "/api/conversations/c1" && request.method() === "GET") {
        await loaded.shut;
        return route.fulfill({ json: { conversation, runs: [run(words)], receipts: {}, activity: {}, nextCursor: null } });
      }
      return route.fallback();
    });
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chat-sent-${name}-${locale}.png` }); };

    await page.goto("https://zirma.test/#p=core.chat");
    const box = page.locator(".chats .composer textarea");
    // Narrow, the page opens on the list: its new-chat row opens the box.
    await page.locator(".chats .composer textarea, .chats .ch-list .st-node").first().waitFor();
    if (!(await box.isVisible())) await page.locator(".chats .ch-list .st-node").first().click();

    // A refused message: nothing stands in for it, and its words are back in the box.
    refuse = true;
    await box.fill(words);
    await box.press("Enter");
    await page.locator(".chats [role=alert]").waitFor();
    assert.equal(await page.locator(".chats .turn[data-sent]").count(), 0, "no turn stands in for a refused message");
    assert.equal(await box.inputValue(), words, "its words are back in the box");

    // A slow network: the message shows at once, the box empties, and it says it is being sent.
    refuse = false;
    await box.press("Enter");
    const standIn = page.locator(".chats .turn[data-sent]");
    await standIn.waitFor({ timeout: 1000 });
    assert.equal((await standIn.locator(".said-text").innerText()).trim(), words);
    assert.equal((await standIn.locator(".working-label").innerText()).trim(), zh ? "发送中" : "Sending");
    assert.equal(await box.inputValue(), "", "the box empties as it is sent");
    assert.equal(await page.locator(".chats .empty").count(), 0, "the empty page gives way to the message");
    await shot("sending");

    // The node took it: the chat opens as itself, and the message still shows while its turn loads.
    sent.open();
    await page.waitForFunction(() => location.hash.includes("c1"));
    await page.locator('.chats .turn[data-sent="accepted"]').waitFor();
    assert.equal((await page.locator(".chats .turn[data-sent] .working-label").innerText()).trim(), zh ? "在想" : "Thinking");
    await shot("accepted");

    // The turn loaded: it takes the stand-in's place, and the message shows once.
    loaded.open();
    await page.locator(".chats .turn#run-r1").waitFor();
    assert.equal(await page.locator(".chats .turn[data-sent]").count(), 0, "the stand-in is gone");
    assert.equal(await page.locator(".chats .said-text", { hasText: words }).count(), 1, "the message shows once");
    await shot("loaded");
  });

  test(`Chats: a message the home node could not be reached for is the same request when sent again untouched (${locale})`, async (t) => {
    const zh = locale === "zh";
    const words = zh ? "帮我看看黑五有什么值得一定要买的" : "What Black Friday deals are worth it?";
    const browser = await chrome(t);
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    page.setDefaultTimeout(8000);
    const state = {
      protocol: 1, cursor: 0, areas: [], receipts: {}, conversations: [], projects: [], proposals: [],
      settings: { locale, pages: { order: [] } }, automations: [], runs: [], notices: [], views: {}, modules: {},
    };
    let offline = true;
    const asked = [];
    await withoutNode(page, state);
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/runs" && request.method() === "POST") {
        asked.push(request.postDataJSON());
        if (offline) return route.abort("connectionfailed");
        return route.fulfill({ status: 202, json: { run: run(request.postDataJSON().goal) } });
      }
      if (pathname === "/api/conversations/c1" && request.method() === "GET") {
        return route.fulfill({ json: { conversation, runs: [run(asked.at(-1).goal)], receipts: {}, activity: {}, nextCursor: null } });
      }
      return route.fallback();
    });
    await page.goto("https://zirma.test/#p=core.chat");
    const box = page.locator(".chats .composer textarea");
    await page.locator(".chats .composer textarea, .chats .ch-list .st-node").first().waitFor();
    if (!(await box.isVisible())) await page.locator(".chats .ch-list .st-node").first().click();
    /** The client has given up on a send after asking `count` times in all: it says so, and nothing stands in. */
    const failed = async (count) => {
      for (let waited = 0; asked.length < count && waited < 100; waited++) await new Promise((resolve) => setTimeout(resolve, 50));
      await page.locator(".chats [role=alert]").waitFor();
      await page.waitForFunction(() => !document.querySelector(".chats .turn[data-sent]"));
    };

    // Unreachable: the client asks three times with one id, then the words are back in the box.
    await box.fill(words);
    await box.press("Enter");
    await failed(3);
    assert.equal(await box.inputValue(), words);
    assert.equal(asked.length, 3);
    const first = asked[0].requestId;
    assert.deepEqual(asked.map((body) => body.requestId), [first, first, first]);

    // A word changed: another message, so another id.
    const changed = `${words} ${zh ? "谢谢" : "Thanks"}`;
    await box.fill(changed);
    await box.press("Enter");
    await failed(6);
    assert.equal(asked.length, 6);
    const second = asked[3].requestId;
    assert.notEqual(second, first);
    assert.equal(await box.inputValue(), changed);

    // Back in reach, sent again untouched: the request that failed, word for word, and it goes through.
    offline = false;
    await box.press("Enter");
    await page.locator(".chats .turn#run-r1").waitFor();
    assert.equal(asked.length, 7);
    assert.deepEqual(asked[6], asked[3]);
    assert.equal(await page.locator(".chats .said-text", { hasText: changed }).count(), 1, "the message shows once");
  });
}
