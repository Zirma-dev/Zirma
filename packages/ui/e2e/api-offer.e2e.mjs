/** A model whose quota is used up (docs/design/talk-views.md §2.1 3), on a real home node with a stand-in engine: under
 * the failed turn Zirma asks whether another connected API should answer, names one, and lets another be picked. Nothing
 * moves to it before that is pressed; then the same question is answered by it and the conversation stays on it. In the
 * panel beside a page, as the phone's sheet, and on the card over the bar at a page's foot; in Chinese and English, with
 * nothing overlapping. With no API connected, or a failure of another kind, nothing is asked. Run with Chrome installed
 * and ZIRMA_UI_DIR pointing at a Vite build (SHOTS=<folder> keeps screenshots). */
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { EngineError, updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, settled, throwawayWorld } from "./browser.mjs";

const SAID = {
  zh: { ask: "陪我复习一遍", spent: "额度用完了。", offer: /换成 API 接着答？.*费用算在那边/, go: "接着答", reply: "从列表开始。" },
  en: { ask: "Go over this with me", spent: "This model's quota is used up.", offer: /Answer with an API instead\?.*charged/, go: "Answer with it", reply: "Lists first." },
};
const PLANS = [
  { id: "gpt-6.1-sol", provider: "openai-codex", name: "GPT-6.1 Sol", reasoning: true, engineDefault: true, subscription: true },
  { id: "claude-opus-5-5", provider: "anthropic", name: "Claude Opus 5.5", reasoning: true, subscription: true },
];
const APIS = [
  { id: "deepseek-v4-pro", provider: "deepseek", name: "DeepSeek V4 Pro", reasoning: true, contextWindow: 1_000_000 },
  { id: "glm-5.3", provider: "zai", name: "GLM 5.3", reasoning: true, contextWindow: 200_000 },
];

/** Parts of the failed turn that overlap, and those that leave the window. */
const looks = (failure) => failure.evaluate((box) => {
  const parts = [...box.querySelectorAll(".failure-title, .failure-mark, .failure-offer p, .failure-offer .pick, .failure-act")].map((el) => ({ name: el.className.baseVal ?? (el.className || el.tagName), box: el.getBoundingClientRect() }));
  const meet = ({ box: a }, { box: b }) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return { overlaps: parts.flatMap((a, at) => parts.slice(at + 1).filter((b) => meet(a, b)).map((b) => `${a.name} | ${b.name}`)), outside: parts.filter(({ box }) => box.left < 0 || box.right > innerWidth).map(({ name }) => name) };
});
const TIDY = { overlaps: [], outside: [] };

/** A home node whose subscription is used up, one note, and a question asked about it that failed. */
async function failed(t, { locale, models = [...PLANS, ...APIS], code = "quota_spent" }) {
  const browser = await chrome(t), said = SAID[locale], asked = [];
  const { dataDir, serve } = throwawayWorld(t, "api-offer");
  const { home, base, op } = await serve({
    modules: [createNotesModule({ defaultRoot: join(dataDir, "Notes") })],
    engine: {
      models: async () => models,
      submit: async ({ model }) => {
        asked.push(model);
        if (!model) throw new EngineError(code, "turned away");
        return { reply: said.reply };
      },
    },
  });
  updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
  await op("note.create", { parent: null, title: "Graphs", body: "- one\n" });
  const ask = async () => (await (await fetch(`${base}/api/runs`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId: "first", goal: said.ask, context: { view: "note.list", open: { id: "Graphs", title: "Graphs" } } }),
  })).json()).run;
  const open = async ({ width, phone = false }) => {
    const context = await browser.newContext({ viewport: { width, height: 780 }, locale: locale === "zh" ? "zh-CN" : "en-US", colorScheme: locale === "zh" ? "light" : "dark", hasTouch: phone, isMobile: phone });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    return page;
  };
  const shot = async (page, name) => { await settled(page); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `api-offer-${locale}-${name}.png`) }); };
  return { base, said, asked, ask, open, shot, modelOf: async (id) => (await (await fetch(`${base}/api/conversations/${id}`)).json()).conversation.model };
}

for (const locale of ["zh", "en"]) for (const [width, phone] of [[1280, false], [375, true]]) {
  test(`a used-up quota: another API is asked about in the panel (${locale}, ${width}px)`, async (t) => {
    const { base, said, asked, ask, open, shot, modelOf } = await failed(t, { locale });
    const run = await ask(), page = await open({ width, phone });
    await page.goto(`${base}/#p=note.list&item=Graphs&c=${run.conversationId}`);
    await page.locator("main.page .nt-title").first().waitFor();
    if (phone) { await page.locator(".dock-zirma").click(); await page.locator(".ask[data-dock]").waitFor(); await page.locator(".dock-zirma").click(); }
    else await page.keyboard.press("Meta+Period");
    const panel = page.locator(".workspace > .zirma"), failure = panel.locator(".run-failure"), offer = failure.locator(".failure-offer");
    await offer.waitFor();
    assert.equal(await failure.locator(".failure-title").textContent(), said.spent);
    assert.match(await offer.locator("p").textContent(), said.offer);
    assert.equal(await offer.locator(".choice-short").textContent(), "DeepSeek V4 Pro", "one is named");
    await settled(page);
    assert.deepEqual(await looks(failure), TIDY);
    await shot(page, `${width}-panel`);

    // Another can be picked, APIs only; picking alone asks nothing and changes nothing.
    await offer.locator(".pick").click();
    assert.deepEqual(await page.getByRole("option").allTextContents(), ["DeepSeek V4 Pro · deepseek", "GLM 5.3 · zai"]);
    await page.getByRole("option", { name: /^GLM 5\.3/ }).click();
    assert.equal(await offer.locator(".choice-short").textContent(), "GLM 5.3");
    assert.deepEqual(asked, [undefined], "nothing went to an API yet");
    assert.equal(await modelOf(run.conversationId), null);

    await offer.getByRole("button", { name: said.go, exact: true }).click();
    await panel.locator(".reply-text", { hasText: said.reply }).waitFor();
    assert.deepEqual(asked, [undefined, "zai/glm-5.3"], "the same question, once, on the one picked");
    assert.equal(await modelOf(run.conversationId), "zai/glm-5.3");
    assert.equal(await failure.count(), 0);
    assert.equal(await panel.locator(".model-picker .choice-short").textContent(), "GLM 5.3", "the input says what it runs on now");
  });
}

for (const locale of ["zh", "en"]) test(`a used-up quota: asked about on the card at a page's foot too (${locale})`, async (t) => {
  const { base, said, asked, open, shot } = await failed(t, { locale }), page = await open({ width: 900 });
  await page.goto(`${base}/#p=note.list&item=Graphs`);
  const field = page.locator("main.page > .ask .ask-form textarea");
  await field.fill(said.ask);
  await field.press("Enter");
  const card = page.locator(".ask-card"), failure = card.locator(".run-failure");
  await failure.locator(".failure-offer").waitFor();
  await settled(page);
  assert.deepEqual(await looks(failure), TIDY);
  await shot(page, "900-card");
  await failure.getByRole("button", { name: said.go, exact: true }).click();
  await card.locator(".reply-text", { hasText: said.reply }).waitFor();
  assert.deepEqual(asked, [undefined, "deepseek/deepseek-v4-pro"]);
});

test("nothing is asked with no API connected, nor when the turn failed for another reason", async (t) => {
  for (const [models, code] of [[PLANS, "quota_spent"], [[...PLANS, ...APIS], "timeout"]]) {
    const { base, ask, open } = await failed(t, { locale: "en", models, code });
    const run = await ask(), page = await open({ width: 1280 });
    const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/models");
    await page.goto(`${base}/#p=core.chat&c=${run.conversationId}`);
    await page.locator(".run-failure .failure-title").waitFor();
    await listed;
    await settled(page);
    assert.equal(await page.locator(".failure-offer").count(), 0, code);
    await page.close();
  }
});
