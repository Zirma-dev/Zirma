/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/settings-google-ai.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). docs/design/google-mcp.md §4–§6: under a
 * connected Google account the AI is let in by a switch of its own, with a sign-in of its own, and it says who reads
 * what the AI is told; with a client of the user's own a second one is made there first; before it is shut out
 * or the account is disconnected, what goes is said, and what Zirma wrote after reading it is the user's to keep. And what Google asks before a change is answered on Today, each of
 * its choices a button. Google is played here. In English and Chinese, wide and at a phone's width, nothing overlapping. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { answerOutbound, askOutbound, asksUser, claimOutbound, enqueueOutbound, listNotices, listOutbound, noteAccountRead, updateSettings } from "@zirma/core";
import { chrome, throwawayWorld } from "./browser.mjs";

const ME = "sam@example.com";
const OPUS = { id: "opus", provider: "anthropic", name: "Opus", reasoning: true, engineDefault: true, listed: true };
const LOCAL = { id: "flash", provider: "deepseek", name: "Flash", reasoning: true, listed: false };
const WORDS = {
  en: { connect: "Connect Google", change: "Calendar: add and change", send: "Gmail: send", together: "all at once", allIn: /can now see and change sam/, ai: /^Let .+ see and change it$/, off: /Only you see it now/, more: /doesn't have what you turned on/, readers: /Only these can see it: Anthropic, OpenAI, xAI, OpenRouter \(with an API key\), and a ChatGPT plan/, turnOff: /^For .+ turn off “Improve the model for everyone” in ChatGPT first/, settings: "Open ChatGPT settings", didIt: "I turned it off", said: /^You said training is off in ChatGPT/, undo: "Undo", other: /sign in to OpenAI Codex under Models/, unlisted: /Flash, which you use now/, make: "Make one", disconnect: "Disconnect", stop: "Turn off", chats: /answers after it read this account are deleted, in 2 conversations/, stopped: /can no longer see sam@example\.com\.$/, goes: /^Copies of your calendar and mail/, stayed: /You wrote in these too, so they stay: A very long title/, ended: /^Google ended the access/, removed: /^Deleted: this answer/, cancel: "Cancel", asks: "Google wants your OK before it makes this change.", view: "View", once: "Allow this once", no: "Don't allow", gone: "Google isn't asking this any more.", idle: "Nothing above is on for it to see", waiting: "2 changes not sent to Google yet won't be.", waitingAll: "3 changes not sent to Google yet won't be.", unseen: /^Notes, Links can't be opened now/, later: /can't be reached now and are deleted once they can: A very long title/ },
  zh: { connect: "连接 Google", change: "日历：加和改", send: "Gmail：发信", together: "一起打开", allIn: /能看和改 sam/, ai: /^让 .+ 看和改$/, off: /现在只有你自己看得到/, more: /上面新开的/, readers: /只有这几家能看到：Anthropic、OpenAI、xAI、OpenRouter（用 API 密钥），还有关掉了训练的 ChatGPT 订阅/, turnOff: /^要让 .+先在 ChatGPT 里关掉「Improve the model for everyone」/, settings: "打开 ChatGPT 设置", didIt: "我关掉了", said: /^你说过 ChatGPT 的训练关掉了/, undo: "撤回", other: /要在「模型」里用 OpenAI Codex 登录/, unlisted: /你现在用的 Flash 不在里面/, make: "去建一个", disconnect: "断开", stop: "关掉", chats: /看过这个账号之后的回答会删掉，一共 2 个对话/, stopped: /看不到 sam@example\.com 了。$/, goes: /^这台 Mac 上存的日程和邮件/, stayed: /这几样你也写过，没有删：A very long title/, ended: /^Google 停了授权/, removed: /^这条回答已删除/, cancel: "取消", asks: "Google 要你先点头，才会改。", view: "查看", once: "允许这一次", no: "不允许", gone: "Google 已经不问这个了。", idle: "上面都关着，没有能看的", waiting: "还没发到 Google 的 2 处改动，不再发了。", waitingAll: "还没发到 Google 的 3 处改动，不再发了。", unseen: /^现在打不开笔记、链接/, later: /现在打不开，能打开了就删：A very long title/ },
};

/** No two things in a row, and no row over the next: every visible piece of the accounts pane apart from the others. */
const overlaps = (page, selector) => page.evaluate((selector) => {
  const boxes = [...document.querySelectorAll(selector)].map((el) => ({ el, box: el.getBoundingClientRect() })).filter(({ box }) => box.width && box.height);
  const hits = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1) hits.push(`${a.el.className}: ${a.el.textContent.slice(0, 30)} / ${b.el.className}: ${b.el.textContent.slice(0, 30)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) hits.push("the page scrolls sideways");
  return hits;
}, selector);

for (const locale of ["en", "zh"]) for (const width of [1180, 390]) {
  const w = WORDS[locale], phone = width < 600;
  const open = async (t) => {
    const browser = await chrome(t);
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, locale: locale === "en" ? "en-US" : "zh-CN", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const shot = async (name) => { if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await page.waitForTimeout(300); await page.screenshot({ path: join(process.env.SHOTS, `google-ai-${locale}-${width}-${name}.png`) }); } };
    return { context, page, shot };
  };

  test(`Settings → Accounts (${locale}, ${width}px): the AI is let in apart, and what goes is said before it or the account is let go`, async (t) => {
    const { serve } = throwawayWorld(t, "settings-google-ai");
    const { home, base } = await serve({ modules: [] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const { context, page, shot } = await open(t);

    const client = { configured: true, source: "built-in", ai: true, offers: ["calRead", "calWrite", "mailSend"], readers: ["Anthropic", "OpenAI", "xAI", "OpenRouter"],
      subscriptions: [{ provider: "openai-codex", name: "ChatGPT", setting: "Improve the model for everyone", at: "https://chatgpt.com/#settings/DataControls", off: false }] };
    const account = { email: ME, capabilities: ["calRead"], broken: false, connectedAt: "2026-12-30T10:00:00Z" };
    const google = { client, accounts: [account] };
    const asked = [];
    const WROTE = [{ ref: "todo:1", title: "Call the dentist" }, { ref: "note:Trip", title: "A very long title of a note about the dentist, the train to the coast and everything else that week" }, { ref: "calendar:zirma:zirma:e1", title: "Dentist" },
      // What the user said themself stays unless they tick it.
      { ref: "note:zirma_notes/About you#1", title: "Goes to the dentist twice a year", said: true }];
    const SAID = WROTE[3].ref;
    let kept = { chats: 0, wrote: [] };
    const left = [];
    let models = [OPUS];
    await page.route("**/api/models", (route) => route.fulfill({ json: { models } }));
    await page.route("**/api/connections", (route) => route.fulfill({ json: { google } }));
    await page.route(`**/api/connections/google/${encodeURIComponent(ME)}/*`, (route) => {
      const action = route.request().url().split("/").at(-1), body = route.request().postDataJSON();
      asked.push([action, body]);
      if (action === "kept") return route.fulfill({ json: kept });
      if (action === "disconnect") { google.accounts = []; return route.fulfill({ json: { revoked: true, stayed: [WROTE[1]] } }); }
      if (!body.on) { delete account.ai; return route.fulfill({ json: { account, stayed: left.splice(0) } }); }
      return route.fulfill({ json: { flow: { id: "f1", url: "https://google.test/consent" } } });
    });
    await context.route("https://google.test/**", (route) => route.fulfill({ contentType: "text/html", body: "Google" }));
    await page.route("**/api/connections/flows/f1", (route) => { account.ai = { capabilities: ["calRead"] }; return route.fulfill({ json: { status: "done", account: ME, capabilities: ["calRead"], missing: [] } }); });
    await page.route("**/api/connections/google/training", (route) => {
      const { provider, off } = route.request().postDataJSON();
      asked.push(["training", provider, off]);
      client.subscriptions[0].off = off;
      models = models.map((one) => (one.provider === provider ? { ...one, listed: off } : one));
      return route.fulfill({ json: { google } });
    });

    await page.goto(`${base}/#p=core.settings`);
    await page.locator("#set-tab-accounts").click();
    const pane = page.locator("#set-pane-accounts"), row = pane.locator(".set-ai");
    const toggle = row.getByRole("switch", { name: w.ai });
    await row.getByText(w.off).waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await pane.getByText(w.readers).waitFor();
    assert.equal(await pane.getByText(w.unlisted).count(), 0);
    await shot("off");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ai-who"), []);

    // Turned on: Google's page opens, and once the user has allowed it there, the switch is on.
    const consent = context.waitForEvent("page");
    await toggle.click();
    assert.equal(new URL((await consent).url()).hostname, "google.test");
    await (await consent).close();
    await page.waitForFunction(() => document.querySelector(".set-ai [role=switch]")?.getAttribute("aria-checked") === "true");
    assert.deepEqual(asked.splice(0), [["ai", { on: true }]]);

    // A capability turned on since is not the AI's until it is allowed; a default model outside the list is said.
    account.capabilities = ["calRead", "calWrite", "mailSend"];
    models = [{ ...OPUS, engineDefault: false }, { ...LOCAL, engineDefault: true }];
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await pane.getByText(w.unlisted).waitFor();
    await row.getByText(w.more).waitFor();
    await shot("more");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ai-who"), []);

    // The user's own word that training is off in a plan: asked once it is signed in to, and theirs to take back.
    const look = () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    assert.equal(await pane.getByText(w.turnOff).count(), 0);
    models = [{ ...OPUS, engineDefault: false }, { ...LOCAL, provider: "openai", engineDefault: true }];
    await look();
    await pane.getByText(w.other).waitFor();
    await shot("other-sign-in");
    models = [{ ...OPUS, engineDefault: false }, { ...LOCAL, provider: "openai-codex", engineDefault: true }];
    await look();
    await pane.getByText(w.turnOff).waitFor();
    assert.equal(await pane.locator(".set-ai-who b").count(), 0, "what to do is said, not that it cannot");
    assert.equal(await pane.getByRole("link", { name: w.settings, exact: true }).getAttribute("href"), "https://chatgpt.com/#settings/DataControls");
    await pane.locator(".set-flow").last().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("training");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ai-who, #set-pane-accounts .set-flow > p, #set-pane-accounts .set-flow .set-actions > *"), []);
    await pane.getByRole("button", { name: w.didIt, exact: true }).click();
    await pane.getByText(w.said).waitFor();
    assert.equal(await pane.getByText(w.turnOff).count(), 0);
    await pane.locator(".set-ai-who").last().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("training-off");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ai-who"), []);
    await pane.getByRole("button", { name: w.undo, exact: true }).click();
    await pane.getByText(w.turnOff).waitFor();
    assert.deepEqual(asked.splice(0), [["training", "openai-codex", true], ["training", "openai-codex", false]]);
    // Turned off: what it answered goes, which is said first; the pages' copies are not spoken of, as they stay.
    kept = { chats: 2, wrote: WROTE };
    await toggle.click();
    await pane.getByText(w.chats).waitFor();
    assert.equal(await pane.getByText(w.goes).count(), 0);
    assert.equal(await toggle.getAttribute("aria-checked"), "true", "nothing is done yet");
    await pane.locator(".set-wrote").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("turning-off");
    assert.deepEqual(await pane.locator(".set-wrote input").evaluateAll((all) => all.map((one) => one.checked)), [true, true, true, false]);
    await pane.getByRole("button", { name: w.cancel, exact: true }).click();
    assert.equal(await pane.locator(".set-wrote").count(), 0);
    await toggle.click();
    await pane.getByRole("button", { name: w.stop, exact: true }).click();
    await pane.getByText(w.stopped).waitFor();
    await page.waitForFunction(() => document.querySelector(".set-ai [role=switch]")?.getAttribute("aria-checked") === "false");
    assert.deepEqual(asked.splice(0), [["kept", null], ["kept", null], ["ai", { on: false, take: ["todo:1", "note:Trip", "calendar:zirma:zirma:e1"], keep: [SAID] }]]);
    // Nothing read yet: turned off at once.
    account.ai = { capabilities: ["calRead"] };
    kept = { chats: 0, wrote: [] };
    await look();
    await page.waitForFunction(() => document.querySelector(".set-ai [role=switch]")?.getAttribute("aria-checked") === "true");
    await toggle.click();
    await page.waitForFunction(() => document.querySelector(".set-ai [role=switch]")?.getAttribute("aria-checked") === "false");
    assert.deepEqual(asked.splice(0), [["kept", null], ["ai", { on: false, take: [], keep: [] }]]);

    // Everything above turned off, one by one: the AI still has its access, so its switch stays, on, to be turned off. And
    // with nothing it said or wrote, but changes it asked for still on their way and places that cannot be looked at, it is asked first.
    account.ai = { capabilities: ["calRead"] };
    account.capabilities = [];
    kept = { chats: 0, wrote: [], waiting: { ai: 2, all: 3 }, unseen: ["note", "link"] };
    await look();
    await row.getByText(w.idle).waitFor();
    assert.equal(await pane.getByText(w.turnOff).count(), 0, "nothing is asked of the user for what nobody can see");
    assert.deepEqual([await toggle.getAttribute("aria-checked"), await toggle.isEnabled(), await row.getByRole("button").count()], ["true", true, 0]);
    await shot("idle");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ai-who"), []);
    await toggle.click();
    await pane.getByText(w.waiting, { exact: true }).waitFor();
    await pane.getByText(w.unseen).waitFor();
    await pane.getByText(w.unseen).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("unseen");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-flow > *"), []);
    // What could not be reached is said by the name it was listed under.
    left.push({ ref: "note:Trip", title: "note:Trip", later: true });
    await pane.getByRole("button", { name: w.cancel, exact: true }).click();
    kept = { ...kept, wrote: WROTE };
    await toggle.click();
    await pane.locator(".set-wrote").waitFor();
    await pane.getByRole("button", { name: w.stop, exact: true }).click();
    await pane.getByText(w.later).waitFor();
    await shot("later");
    assert.equal(await row.count(), 0, "nothing on, and no access: no row");
    assert.deepEqual(asked.splice(0), [["kept", null], ["kept", null], ["ai", { on: false, take: ["todo:1", "note:Trip", "calendar:zirma:zirma:e1"], keep: [SAID] }]]);
    account.capabilities = ["calRead", "calWrite", "mailSend"];

    // Ended at Google's side: said in the account's own rows, and what to do there.
    account.ai = { capabilities: [], broken: true, ended: true };
    Object.assign(account, { broken: true, ended: true });
    await look();
    await pane.getByText(w.ended).waitFor();
    await pane.locator(".set-ended").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("ended");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ended, #set-pane-accounts .set-ai-who"), []);
    // The AI's alone: it can be turned off there, and the pages go on.
    Object.assign(account, { broken: false, ended: undefined });
    await look();
    await page.waitForFunction(() => document.querySelector(".set-ai")?.nextElementSibling?.classList.contains("set-ended"));
    assert.equal(await toggle.isEnabled(), true);
    await shot("ai-ended");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-ended, #set-pane-accounts .set-ai-who"), []);
    delete account.ai;

    // A client of the user's own for the pages alone: the AI's is made here first.
    google.client = { configured: true, source: "file", ai: false, offers: ["calRead", "calWrite", "mailRead", "mailModify", "mailSend"] };
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await row.getByRole("button", { name: w.make }).click();
    await pane.locator("a[href*='calendarmcp.googleapis.com']").waitFor();
    assert.equal(await pane.locator(".set-ai-who").count(), 0);
    await shot("client");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-flow"), []);

    // Disconnected: what goes is said, and what Zirma wrote is ticked to go; one the user keeps is not taken.
    kept = { chats: 2, wrote: WROTE, waiting: { ai: 2, all: 3 } };
    await pane.getByRole("button", { name: w.disconnect, exact: true }).first().click();
    await pane.getByText(w.goes).waitFor();
    await pane.getByText(w.waitingAll, { exact: true }).waitFor();
    await pane.getByText(w.chats).waitFor();
    await pane.locator(".set-wrote").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("disconnecting");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-wrote label > *, #set-pane-accounts .set-flow > *"), []);
    await pane.locator(".set-wrote").getByRole("checkbox").first().uncheck();
    await pane.locator(".set-flow").getByRole("button", { name: w.disconnect, exact: true }).click();
    await pane.getByText(w.stayed).waitFor();
    await shot("disconnected");
    assert.equal(await pane.locator(".set-wrote").count(), 0);
    assert.deepEqual(asked, [["kept", null], ["disconnect", { take: ["note:Trip", "calendar:zirma:zirma:e1"], keep: [SAID, "todo:1"] }]]);
  });

  test(`Settings → Accounts (${locale}, ${width}px): what is wanted is picked once, the AI too, and Google is gone to once`, async (t) => {
    const { serve } = throwawayWorld(t, "settings-google-together");
    const { home, base } = await serve({ modules: [] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const { context, page, shot } = await open(t);
    const ALL = ["calRead", "calWrite", "mailSend"];
    const google = { client: { configured: true, source: "built-in", ai: true, offers: ALL, readers: ["Anthropic"], subscriptions: [{ provider: "openai-codex", name: "ChatGPT", setting: "Improve the model for everyone", at: "https://chatgpt.com/#settings/DataControls", off: false }] }, accounts: [] };
    const asked = [];
    let allowed = false;
    await page.route("**/api/models", (route) => route.fulfill({ json: { models: [OPUS] } }));
    await page.route("**/api/connections", (route) => route.fulfill({ json: { google } }));
    await page.route("**/api/connections/google/connect", (route) => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: { flow: { id: "f1", url: "https://google.test/pages" } } }); });
    await context.route("https://google.test/**", (route) => route.fulfill({ contentType: "text/html", body: "Google" }));
    await page.route("**/api/connections/flows/f1", (route) => {
      google.accounts = [{ email: ME, capabilities: ALL, broken: false, connectedAt: "2026-12-30T10:00:00Z" }];
      return route.fulfill({ json: { status: "done", account: ME, capabilities: ALL, missing: [], next: { id: "f2", url: "https://google.test/ai" } } });
    });
    await page.route("**/api/connections/flows/f2", (route) => {
      if (!allowed) return route.fulfill({ json: { id: "f2", status: "waiting", url: "https://google.test/ai" } });
      google.accounts[0].ai = { capabilities: ALL };
      return route.fulfill({ json: { status: "done", account: ME, capabilities: ALL, missing: [] } });
    });
    await page.goto(`${base}/#p=core.settings`);
    await page.locator("#set-tab-accounts").click();
    const pane = page.locator("#set-pane-accounts"), chip = (name) => pane.locator(".set-chips").getByRole("button", { name });
    for (const name of [w.change, w.send, w.ai]) { assert.equal(await chip(name).getAttribute("aria-pressed"), "false"); await chip(name).click(); assert.equal(await chip(name).getAttribute("aria-pressed"), "true"); }
    await shot("pick");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-hero .chip, #set-pane-accounts .set-hero .set-button, #set-pane-accounts .set-hero p"), []);

    const opened = context.waitForEvent("page");
    await pane.getByRole("button", { name: w.connect, exact: true }).click();
    await opened;
    // The browser is at the second question by now: that is the one waited for, in the account's own rows.
    await pane.locator(".set-rows .set-flow a[href='https://google.test/ai']").waitFor();
    assert.equal(await pane.getByRole("switch", { name: w.ai }).getAttribute("aria-checked"), "false");
    await shot("second");
    allowed = true;
    await pane.getByText(w.allIn).waitFor();
    await page.waitForFunction(() => document.querySelector(".set-ai [role=switch]")?.getAttribute("aria-checked") === "true");
    assert.deepEqual(asked.splice(0), [{ capabilities: ALL, ai: true }]);
    assert.equal(context.pages().length, 2, "one page opened, not two");
    for (const name of [w.change, w.send, w.ai]) assert.equal(await chip(name).getAttribute("aria-pressed"), "false", "another account starts from the plain choice");
    assert.equal(await pane.getByRole("button", { name: w.together }).count(), 0);

    // An account with most of it still off: the rest in one go.
    google.accounts = [{ email: ME, capabilities: ["calRead"], broken: false, connectedAt: "2026-12-30T10:00:00Z" }];
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await pane.getByRole("button", { name: w.together }).waitFor();
    await shot("at-once");
    assert.deepEqual(await overlaps(page, "#set-pane-accounts .set-row > *, #set-pane-accounts .set-at-once, #set-pane-accounts .set-ai-who"), []);
    await pane.getByRole("button", { name: w.together }).click();
    await page.waitForFunction(() => !document.querySelector(".set-at-once"));
    assert.deepEqual(asked, [{ capabilities: ["calWrite", "mailSend"], account: ME, ai: true }]);
  });

  if (!phone) test(`An answer taken away while its conversation is open (${locale}, ${width}px): a line says so, and the question stays`, async (t) => {
    const { serve } = throwawayWorld(t, "open-chat-cleared");
    let home;
    const served = await serve({ modules: [], engine: { submit: async () => { noteAccountRead(home.world, ME, true); return { reply: "The dentist is at ten." }; } } });
    home = served.home;
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const { run } = await (await fetch(`${served.base}/api/runs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: "r1", goal: "What is on today" }) })).json();
    await home.idle();
    const { page, shot } = await open(t);
    await page.goto(`${served.base}/#p=core.chat&c=${run.conversationId}`);
    await page.getByText("The dentist is at ten.").first().waitFor();
    await home.forgetter.forget(ME, { pages: true, decided: true }).finish();
    await page.getByText(w.removed).first().waitFor();
    assert.equal(await page.getByText("The dentist is at ten.").count(), 0);
    await page.locator(".turn").getByText("What is on today").waitFor();
    await shot("removed");
    assert.equal(await page.locator("[role=alert]").count(), 0);
  });

  test(`Today (${locale}, ${width}px): what Google asks before a change is answered there`, async (t) => {
    const { serve } = throwawayWorld(t, "today-google-asks");
    const { home, base } = await serve({ modules: [] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    enqueueOutbound(home.world, { module: "calendar", action: "move", payload: { account: ME, eventId: "e1" }, preview: "Move “Standup” to Fri 10:00", idempotent: true });
    const claimed = claimOutbound(home.world, "calendar");
    askOutbound(home.world, claimed.id, { message: "**[Standup](https://calendar.google.com/calendar/event?eid=e1)**  \nFri, Jan 8 · 10:00–10:15 AM PST  \nYou, [ana@example.com](https://contacts.google.com/ana@example.com)\\*\n\n\\*Calendar not visible", choices: [{ value: "ALLOW_ONCE" }, { value: "ALLOW_AUDIENCE_ALWAYS" }, { value: "ALLOW_TOOL_ALWAYS" }, { value: "DENY_ONCE", refuses: true }] });
    const { page, shot } = await open(t);
    await page.goto(`${base}/#p=core.today`);
    await page.getByText(w.asks).first().waitFor();
    await page.getByRole("button", { name: w.view, exact: true }).click();
    const card = page.getByRole("dialog");
    // Google writes it in Markdown: shown as it means it, no marks left over.
    await card.getByText("Calendar not visible", { exact: false }).waitFor();
    assert.doesNotMatch(await card.innerText(), /\*\*|\]\(|\\/);
    await shot("asking");
    const buttons = card.locator(".inbox-actions button");
    assert.equal(await buttons.count(), 4);
    assert.deepEqual(await overlaps(page, "[role=dialog] .inbox-actions button"), []);
    for (let n = 0; n < 4; n++) { const box = await buttons.nth(n).boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width, "each choice is on the screen"); }
    await card.getByRole("button", { name: w.no, exact: true }).waitFor();
    // Just before this press arrives, another device answers, and Google asks about something else: the press was for
    // the question that was on the screen, so it allows nothing.
    await page.route("**/api/outbound/*/answer", async (route) => {
      answerOutbound(home.world, claimed.id, "ALLOW_ONCE", 1);
      const again = claimOutbound(home.world, "calendar");
      askOutbound(home.world, again.id, { message: "Invite everyone at example.org?", choices: [{ value: "ALLOW_ONCE" }, { value: "DENY_ONCE", refuses: true }] });
      await route.continue();
    }, { times: 1 });
    await card.getByRole("button", { name: w.once, exact: true }).click();
    // The card of the question that is gone is closed; the page says why, and has the new one.
    await card.waitFor({ state: "detached" });
    await page.getByText(w.gone).first().waitFor();
    await shot("asked-again");
    const [waits] = listOutbound(home.world);
    assert.deepEqual([asksUser(waits), waits.question.asked], [true, 2], "still waiting for an answer, to the new question");
    // The page may still have the notice of the question that is gone for a moment: pressing that one opens nothing.
    const anew = card.getByText("Invite everyone at example.org?"), until = Date.now() + 8000;
    while (!await anew.count() && Date.now() < until) { if (!await card.count()) await page.getByRole("button", { name: w.view, exact: true }).click(); await page.waitForTimeout(100); }
    await anew.waitFor();
    await card.getByRole("button", { name: w.once, exact: true }).click();
    await card.waitFor({ state: "detached" });
    const [change] = listOutbound(home.world);
    assert.deepEqual([change.state, change.answer], ["queued", "ALLOW_ONCE"]);
    assert.deepEqual(listNotices(home.world, { states: ["pending", "claimed", "presented"] }).filter((notice) => notice.kind === "outbound"), []);
  });
}
