/** The model in the input of Zirma's panel (docs/design/talk-views.md §2.1 5), on a real home node with a stand-in
 * engine: a turn that failed because the model is out of quota is tried again on another one, picked right there. Beside a
 * page, in a narrow window and as the phone's sheet, in Chinese and English, nothing in the input overlaps, also while a
 * turn is at work and words are typed, when the row has the most buttons. Run with Chrome installed and ZIRMA_UI_DIR
 * pointing at a Vite build (SHOTS=<folder> keeps screenshots). */
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { EngineError, updateSettings } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import { chrome, settled, throwawayWorld } from "./browser.mjs";

const SAID = {
  zh: { ask: "陪我复习一遍", busy: /额度用完/, again: "重新生成", reply: "从列表开始。", next: "先讲遍历", more: "顺便说说各自适合什么情况" },
  en: { ask: "Go over this with me", busy: /out of quota/, again: "Regenerate", reply: "Lists first.", next: "Traversal first", more: "And when is each of them better" },
};
const MODELS = [
  { id: "gpt-6.1-sol", provider: "openai-codex", name: "GPT-6.1 Sol", reasoning: true, engineDefault: true },
  { id: "claude-opus-5-5", provider: "anthropic", name: "Claude Opus 5.5", reasoning: true },
];

/** What in the input overlaps or leaves it, and how wide the model's name is. */
const looks = (page) => page.evaluate(() => {
  const input = document.querySelector(".workspace > .zirma .composer"), edge = input.getBoundingClientRect();
  const parts = [...input.querySelectorAll("textarea, .talk-tuning > .pick, .composer-bar button, .pick-tip")].filter((el) => !el.closest(".talk-tuning .session-tuning-options") && !(el.closest(".pick-tip") && !el.matches(".pick-tip")))
    .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent, tip: el.matches(".pick-tip"), box: el.getBoundingClientRect() })).filter(({ box }) => box.width && box.height);
  const meet = ({ box: a }, { box: b }) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return {
    overlaps: parts.flatMap((a, at) => parts.slice(at + 1).filter((b) => meet(a, b)).map((b) => `${a.name} | ${b.name}`)),
    outside: parts.filter(({ tip, box }) => !tip && (box.left < edge.left || box.right > edge.right || box.top < edge.top || box.bottom > edge.bottom)).map(({ name }) => name),
    named: input.querySelector(".model-picker .choice-value").getBoundingClientRect().width > 60,
  };
});
const TIDY = { overlaps: [], outside: [], named: true };

for (const locale of ["zh", "en"]) for (const [width, phone] of [[1280, false], [900, false], [375, true]]) {
  test(`out of quota, another model in the panel (${locale}, ${width}px)`, async (t) => {
    const browser = await chrome(t), said = SAID[locale];
    const { dataDir, serve, onEnd } = throwawayWorld(t, "panel-model");
    const asked = [];
    let hold = null, letGo = () => undefined;
    onEnd(() => letGo());
    const { home, base, op } = await serve({
      modules: [createNotesModule({ defaultRoot: join(dataDir, "Notes") })],
      engine: {
        models: async () => MODELS,
        submit: async ({ model }) => {
          asked.push(model);
          if (!model) throw new EngineError("rate_limited", "out of quota");
          await hold;
          return { reply: said.reply };
        },
      },
    });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    await op("note.create", { parent: null, title: "Graphs", body: "- one\n" });
    const { run } = await (await fetch(`${base}/api/runs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "first", goal: said.ask, context: { view: "note.list", open: { id: "Graphs", title: "Graphs" } } }),
    })).json();
    const context = await browser.newContext({ viewport: { width, height: 780 }, locale: locale === "zh" ? "zh-CN" : "en-US", colorScheme: locale === "zh" ? "light" : "dark", hasTouch: phone, isMobile: phone });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const shot = async (name) => { await settled(page); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `panel-model-${locale}-${width}-${name}.png`) }); };
    await page.goto(`${base}/#p=note.list&item=Graphs&c=${run.conversationId}`);
    const panel = page.locator(".workspace > .zirma"), model = panel.locator(".model-picker"), field = panel.locator("textarea");
    await page.locator("main.page .nt-title").first().waitFor();
    // On a phone the first tap brings the bar, the second the whole conversation.
    if (phone) { await page.locator(".dock-zirma").click(); await page.locator(".ask[data-dock]").waitFor(); await page.locator(".dock-zirma").click(); }
    else await page.keyboard.press("Meta+Period");
    await panel.locator(".turn").getByText(said.busy).waitFor();
    await settled(page);
    assert.equal(await model.locator(".choice-short").textContent(), "GPT-6.1 Sol", "the one that ran it, by name");
    assert.deepEqual(await looks(page), TIDY, "the failed turn");
    await shot("1-failed");

    await model.click();
    await shot("2-list");
    await page.getByRole("option", { name: /^Claude Opus 5\.5 ·/ }).click();
    await page.waitForFunction(() => document.querySelector(".workspace > .zirma .model-picker .choice-short")?.textContent === "Claude Opus 5.5");
    await panel.locator(".turn").last().getByRole("button", { name: said.again }).click();
    await panel.locator(".reply-text", { hasText: said.reply }).waitFor();
    assert.deepEqual(asked, [undefined, "anthropic/claude-opus-5-5"], "tried again on the one just picked");

    hold = new Promise((done) => { letGo = done; });
    await field.fill(said.next);
    await panel.locator(".send").click();
    await page.waitForFunction(() => document.querySelector(".workspace > .zirma textarea").value === "");
    await panel.locator(".working").first().waitFor();
    await field.fill(said.more);
    await panel.locator(".send-after").waitFor();
    await settled(page);
    assert.deepEqual(await looks(page), TIDY, "at work, with words typed");
    await shot("3-working");
  });
}
