/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/chat-model.e2e.mjs
 * (ZIRMA_UI_DIR=<folder> tests a build made elsewhere; SHOTS=<folder> keeps screenshots). A conversation with Zirma has
 * the model, thinking and speed in its input (docs/design/talk-views.md §2.1 5), on the Chats page and in the panel beside
 * a page alike: a new chat picks them before its first message, which carries them; an open one changes them in place. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, settled, withoutNode } from "./browser.mjs";

const now = new Date().toISOString();
const conversation = (id, title, extra = {}) => ({
  id, title, createdAt: now, updatedAt: now, archivedAt: null, model: null, thinking: null, speed: null, busy: 0, attention: 0,
  lastGoal: title, projectId: null, mode: null, base: null, ...extra,
});
const models = [
  { id: "flash", provider: "deepseek", name: "DeepSeek Flash", reasoning: true, engineDefault: true },
  { id: "gpt-5.4", provider: "openai", name: "GPT-5.4", reasoning: true },
];

for (const locale of ["en", "zh"]) for (const [width, height] of [[1280, 800], [390, 780]]) {
  test(`a conversation: its model in the input (${locale}, ${width}px)`, async (t) => {
    const browser = await chrome(t);
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(5000);
    const zh = locale === "zh";
    const open = conversation("c1", zh ? "搬家清单" : "Moving checklist", { model: "openai/gpt-5.4" });
    const conversations = [open];
    const state = {
      protocol: 1, cursor: 0, areas: [], receipts: {}, conversations, projects: [], proposals: [],
      settings: { locale, pages: { order: [] }, model: "deepseek/flash" }, automations: [], runs: [], notices: [],
      views: { todo: [{ id: "list", title: "Todos" }] }, modules: { todo: { today: "2026-11-27", todos: [] } },
    };
    const submitted = [], updated = [];
    await withoutNode(page, state);
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname === "/api/models") return route.fulfill({ json: { models } });
      if (pathname === "/api/runs" && request.method() === "POST") {
        const body = request.postDataJSON();
        submitted.push(body);
        const made = conversation("c2", body.goal, { model: body.model ?? null, thinking: body.thinking ?? null, speed: body.speed ?? null });
        return route.fulfill({ status: 202, json: { replayed: false, run: { id: "r2", requestId: body.requestId, conversationId: made.id, goal: body.goal, profile: "chat", state: "queued",
          createdAt: now, updatedAt: now, attempt: 0, leaseOwner: null, leaseUntil: null, cancelRequested: false, outcome: null, request: null, context: null, automationId: null } } });
      }
      const one = pathname.match(/^\/api\/conversations\/([^/]+)$/);
      if (one && request.method() === "GET") {
        const found = one[1] === "c1" ? open : conversation(one[1], "hi", { model: submitted.at(-1)?.model ?? null, thinking: submitted.at(-1)?.thinking ?? null });
        return route.fulfill({ json: { conversation: found, runs: [], receipts: {}, activity: {}, nextCursor: null } });
      }
      if (one) { updated.push(request.postDataJSON()); return route.fulfill({ json: { conversation: open } }); }
      return route.fallback();
    });
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chat-model-${name}-${locale}-${width}.png` }); };
    const CHATS = ".chats .ch-open", PANEL = ".workspace > .zirma";
    const row = page.locator(`${CHATS} .composer .talk-tuning`);
    const picker = row.locator(".model-picker");
    /** Overlaps among what is in the input and in the little sheet above it, and what of them is not where it belongs. */
    const fits = (where) => page.evaluate((where) => {
      const boxes = (selector) => [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect()).filter((box) => box.width && box.height);
      const hits = (list) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length;
      const input = document.querySelector(`${where} .composer`).getBoundingClientRect();
      const inside = boxes(`${where} .composer textarea, ${where} .composer-bar > :not(.talk-tuning), ${where} .talk-tuning > .pick`);
      const sheet = boxes(`${where} .talk-tuning > .session-tuning-options > *`);
      return {
        hits: hits(inside) + hits(sheet),
        outside: inside.filter((box) => box.left < input.left || box.right > input.right || box.bottom > input.bottom).length + sheet.filter((box) => box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > input.top).length,
        scroll: document.documentElement.scrollWidth > innerWidth + 1,
      };
    }, where);
    const TIDY = { hits: 0, outside: 0, scroll: false };
    const named = (where, name) => page.waitForFunction(([where, name]) => document.querySelector(`${where} .model-picker`)?.textContent.includes(name), [where, name]);

    // On a phone the list comes first: tap into the chat.
    const into = async (hash, title) => {
      await page.goto(`https://zirma.test/#${hash}`);
      const list = page.locator(".chats > .ch-list, .chats .ch-list");
      await Promise.race([row.waitFor(), list.first().waitFor()]);
      if (!(await row.count())) {
        const node = title ? list.locator(".st-node", { hasText: title }) : list.locator(".st-node").first();
        await node.first().click();
      }
      await row.waitFor();
    };

    // A new chat: the row is there before the first message, on the default.
    await into("p=core.chat");
    await named(CHATS, "DeepSeek Flash");
    assert.deepEqual(await fits(CHATS), TIDY, "nothing overlaps or leaves the input");
    await shot("new");

    // Picked before sending, the first message carries the model and the level.
    await picker.click();
    await page.getByRole("option", { name: /GPT-5\.4/ }).click();
    await row.locator(".session-tuning").click();
    await row.getByRole("combobox", { name: zh ? /思考强度/ : /^Thinking/ }).click();
    await page.getByRole("option", { name: zh ? "多想" : "Think hard", exact: true }).click();
    assert.equal(await row.locator(".session-tuning-options").isVisible(), true, "a choice made in it leaves the sheet open");
    assert.deepEqual(await fits(CHATS), TIDY, "with thinking and speed open, too");
    await shot("picked");
    await page.keyboard.press("Escape");
    assert.equal(await row.locator(".session-tuning-options").isVisible(), false, "Esc puts it away");
    await page.locator(".chats .composer textarea").fill(zh ? "你好" : "hi");
    await page.locator(".chats .composer .send").click();
    await page.waitForFunction(() => location.hash.includes("c2"));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].model, "openai/gpt-5.4");
    assert.equal(submitted[0].thinking, "high");
    assert.equal(submitted[0].conversationId, undefined, "it starts the conversation");

    // An open chat: its own model shown, a change goes to that conversation.
    await into("p=core.chat&c=c1", open.title);
    await named(CHATS, "GPT-5.4");
    await picker.click();
    await page.getByRole("option", { name: /DeepSeek Flash · deepseek/ }).click();
    await page.waitForFunction(() => !document.querySelector(".choice-menu"));
    assert.equal(updated.at(-1)?.model, "deepseek/flash");
    assert.equal(await page.locator(`${CHATS} :is(.mode, .session-settings)`).count(), 0, "permission modes, and a row of their own, are for sessions only");

    // Zirma's panel beside a page: the same, in the same place. The one open there is the one that was open.
    if (width >= 768) {
      await page.goto("https://zirma.test/#p=todo.list&c=c1");
      await page.locator('.side-nav [data-page="core.chat"]').waitFor();
      await page.keyboard.press("Meta+Period");
      await named(PANEL, "GPT-5.4");
      await settled(page);
      assert.deepEqual(await fits(PANEL), TIDY, "the panel is narrow: still nothing overlaps");
      await shot("panel");
      const before = updated.length;
      await page.locator(`${PANEL} .model-picker`).click();
      await page.getByRole("option", { name: /DeepSeek Flash · deepseek/ }).click();
      await page.waitForFunction(() => !document.querySelector(".choice-menu"));
      assert.deepEqual(updated.slice(before).map(({ requestId, ...change }) => change), [{ model: "deepseek/flash" }], "changed for that conversation, and nothing else of it");
      await page.locator(`${PANEL} .session-tuning`).click();
      assert.deepEqual(await fits(PANEL), TIDY, "with thinking and speed open, too");
      await shot("panel-open");
      // A press beside it puts it away.
      await page.locator(`${PANEL} textarea`).click();
      assert.equal(await page.locator(`${PANEL} .session-tuning-options`).isVisible(), false);

      // A new one in the panel carries what was picked for it.
      await page.goto("https://zirma.test/#p=todo.list");
      await named(PANEL, "DeepSeek Flash");
      await page.locator(`${PANEL} .model-picker`).click();
      await page.getByRole("option", { name: /GPT-5\.4/ }).click();
      await page.locator(`${PANEL} textarea`).fill(zh ? "你好" : "hi");
      await page.locator(`${PANEL} .send`).click();
      await page.waitForFunction(() => location.hash.includes("c2"));
      assert.equal(submitted.length, 2);
      assert.equal(submitted[1].model, "openai/gpt-5.4");
      assert.equal(submitted[1].conversationId, undefined, "it starts the conversation");
    }
  });
}
