/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/line-unread.e2e.mjs
 * Words typed under the calendar that the model could not read (docs/design/one-line.md 2.6), on a real node with a
 * stand-in model, in Chinese on a phone and in English on a desktop. The sentence is the kind that went wrong: two
 * days that are something, then a dinner on the second with its hour after a comma.
 * - It fails: the foot of the window says so and why, and where the words are. On Today and Todos its row says so too,
 *   with a way to read it again; nothing overlaps and nothing reaches past the window.
 * - Read again, by then on another page than the one it was typed on: both events go straight into the calendar, since
 *   the words name their days and the hour; the line's todo is the dinner's; Undo takes back all of it.
 * - Words still being read when the user goes to another page, or the page is loaded anew (a phone that had let it go),
 *   are finished there: the event said outright goes into the calendar all the same, once.
 * - Out of quota, with APIs connected: the row asks whether one of them should read it, on Today and on Todos, and names
 *   one. Nothing goes to an API, and the line stays as it is, before that is pressed; then the one picked reads it, this
 *   line only, and what it makes of it goes in as any other. The next line is the user's own model's again. An API that
 *   has no quota either is not named again, and "read again" goes back to the user's own model. From the calendar, the card the foot's line opens asks the same, and comes to the same.
 * Screenshots go to SHOTS when set. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineError, getRun, openProposal, updateSettings, withCoreContext } from "@zirma/core";
import { calendarModule } from "@zirma/module-calendar";
import { todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const shots = process.env.SHOTS?.replace(/\/$/, "");
const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const at = (date, time) => new Date(`${date}T${time}`).toISOString();
/** Two days in a row of one month. */
const offset = [3, 4, 5].find((days) => day(days).slice(0, 7) === day(days + 1).slice(0, 7));
const [first, second] = [day(offset), day(offset + 1)];
const [, month, number] = first.split("-").map(Number);
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1];

const WORDS = {
  zh: {
    line: `${month}月${number}和${number + 1}是爸妈的结婚纪念日，${number + 1}号晚上要去juniper吃晚餐，6:15pm`, days: "纪念日", dinner: "在 Juniper 吃晚餐",
    failed: "没读成：额度用完了。原话先记在今天", row: "没读成：额度用完了", again: "再读一次", written: /「在 Juniper 吃晚餐」记在.+18:15，日历里加了 2 件/, undo: "撤销", undone: "撤销了",
  },
  en: {
    line: `Staying in Napa on ${MONTH} ${number}, dinner at Juniper on ${MONTH} ${number + 1} at 6:15pm`, days: "Napa", dinner: "Dinner at Juniper",
    failed: /^Couldn't read it: .+\. Kept as typed: Today$/, row: /^Not read: /, again: "Read again", written: /“Dinner at Juniper” → .+18:15, and 2 in the calendar/, undo: "Undo", undone: "Undone",
  },
};

for (const [locale, width] of [["zh", 390], ["en", 1180]]) test(`words nobody could read say so, and are read again (${locale}, ${width}px)`, async (t) => {
  const words = WORDS[locale], phone = width < 600;
  const { serve } = throwawayWorld(t, "line-unread");
  let world, asked = 0;
  const { home, base } = await serve({ modules: [todoModule, calendarModule], engine: {
    models: async () => [{ id: "stand-in", provider: "test", name: "Stand-in", reasoning: false }],
    submit: async (request) => {
      if (++asked === 1) throw new EngineError("quota_spent");
      const { run } = getRun(world, request.turn);
      const into = { account: "zirma", calendarId: "zirma", calendar: "Zirma" };
      const steps = [
        { op: "calendar.add", preview: words.days, input: { ...into, title: words.days, when: { date: first, endDate: locale === "zh" ? second : first }, eventId: "event0123456789abcdefghij01" } },
        { op: "calendar.add", preview: words.dinner, input: { ...into, title: words.dinner, when: { start: at(second, "18:15"), end: at(second, "20:15") }, eventId: "event0123456789abcdefghij02" } },
      ];
      withCoreContext({ actor: "alfred", run: { id: run.id, owner: run.leaseOwner } }, () => {
        const proposal = openProposal(world, { title: words.dinner, summary: "", steps, conversationId: run.conversationId });
        todoModule.proposed(world, { id: proposal.id, steps, replaced: [] });
      });
      return { reply: "ok" };
    },
  } });
  world = home.world;
  updateSettings(world, { locale, firstRunAt: new Date().toISOString() });
  await home.syncModule("calendar");

  const browser = await chrome(t);
  const page = await browser.newPage({ viewport: { width, height: 860 }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  page.setDefaultTimeout(8000);
  const seen = [];
  page.on("pageerror", (error) => seen.push(error.message));
  const shoot = async (name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/unread-${name}-${locale}.png` }); } };
  /** The row's own words on top of each other, and anything past the window's right edge. */
  const tidy = async (row) => assert.deepEqual(await row.evaluate((root) => {
    const boxes = [...root.querySelectorAll("b, .today-text > span, .today-note, .today-when, .today-go, .todo-slip-what, .todo-slip button, .todo-title")]
      .filter((el) => el.checkVisibility()).flatMap((el) => [...el.getClientRects()]).filter((box) => box.width && box.height);
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++;
    }
    return { overlaps, wide: [...root.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length };
  }), { overlaps: 0, wide: 0 });
  const tell = page.locator(".tell");

  await page.goto(`${base}/#p=calendar.week`);
  await page.locator(".calendar .cal-bar").waitFor();
  const field = page.locator(".ask-form [role=combobox]");
  if (phone && !(await field.isVisible())) await page.locator(".dock-zirma").click();
  await field.fill(words.line);
  await field.press("Enter");
  await tell.locator("span").getByText(words.failed, typeof words.failed === "string" ? { exact: true } : {}).waitFor();
  await shoot("calendar");

  // The todo page's row, then Today's.
  await page.goto(`${base}/#p=todo.list`);
  const todo = page.locator("li", { hasText: words.line }).filter({ hasText: words.again }).first();
  await todo.locator(".todo-slip-what").getByText(words.row).waitFor();
  await tidy(todo);
  await shoot("todos");
  await page.goto(`${base}/#p=core.today`);
  const row = page.locator(".today-row", { hasText: words.line });
  await row.getByText(words.row).waitFor();
  await tidy(row);
  await shoot("today");

  await row.getByRole("button", { name: words.again }).click();
  await tell.locator("span").getByText(words.written).waitFor();
  await row.waitFor({ state: "detached" });
  const events = () => world.db.prepare("SELECT title, starts FROM calendar_own ORDER BY starts").all().map((event) => [event.title, event.starts]);
  assert.deepEqual(events(), [[words.days, first], [words.dinner, `${second}T18:15`]]);
  const todos = () => world.db.prepare("SELECT payload FROM todo_items").all().map((item) => JSON.parse(item.payload)).filter((item) => !item.archivedAt).map((item) => [item.title, item.due, item.at]);
  assert.ok(todos().some(([title, due, hour]) => title === words.dinner && due === second && hour === "18:15"));
  assert.ok(!todos().some(([title]) => title === words.line), "the sentence is not left on today");
  await shoot("read");
  await tell.getByRole("button", { name: words.undo }).click();
  await tell.locator("span").getByText(words.undone, { exact: true }).waitFor();
  assert.deepEqual(events(), []);
  assert.equal(asked, 2);
  assert.deepEqual(seen, [], "no error on the page");
});

test("words still being read when the page is left are finished on the page that is open then", async (t) => {
  const { serve, onEnd } = throwawayWorld(t, "line-left");
  let world, release;
  const gate = new Promise((resolve) => { release = resolve; });
  onEnd(() => release());
  const { home, base } = await serve({ modules: [todoModule, calendarModule], engine: {
    models: async () => [{ id: "stand-in", provider: "test", name: "Stand-in", reasoning: false }],
    submit: async (request) => {
      await gate;
      const { run } = getRun(world, request.turn);
      const steps = [{ op: "calendar.add", preview: "Dinner at Juniper", input: { account: "zirma", calendarId: "zirma", calendar: "Zirma", title: "Dinner at Juniper", when: { start: at(second, "18:15"), end: at(second, "20:15") }, eventId: "event0123456789abcdefghij03" } }];
      withCoreContext({ actor: "alfred", run: { id: run.id, owner: run.leaseOwner } }, () => {
        const proposal = openProposal(world, { title: "Dinner at Juniper", summary: "", steps, conversationId: run.conversationId });
        todoModule.proposed(world, { id: proposal.id, steps, replaced: [] });
      });
      return { reply: "ok" };
    },
  } });
  world = home.world;
  updateSettings(world, { locale: "en", firstRunAt: new Date().toISOString() });
  await home.syncModule("calendar");
  const browser = await chrome(t);
  const page = await browser.newPage({ viewport: { width: 1180, height: 860 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${base}/#p=calendar.week`);
  const field = page.locator(".ask-form [role=combobox]");
  await field.fill(`Dinner at Juniper on ${MONTH} ${number + 1} at 6:15pm`);
  await field.press("Enter");
  await page.locator(".cal-reads:visible").first().waitFor();
  // A page drawn from nothing: only what the device kept tells it that this line was its own.
  await page.waitForFunction(() => localStorage.getItem("zirma.said")?.includes("Juniper"));
  await page.goto(`${base}/#p=core.today`);
  await page.reload();
  await page.locator(".today-row", { hasText: "Juniper" }).waitFor();
  release();
  await page.locator(".tell span").getByText(/“Dinner at Juniper” → .+18:15, and in the calendar/).waitFor();
  assert.deepEqual(world.db.prepare("SELECT title, starts FROM calendar_own").all().map((event) => [event.title, event.starts]), [["Dinner at Juniper", `${second}T18:15`]]);
  assert.equal(await page.evaluate(() => localStorage.getItem("zirma.said")), "{}", "finished once, and forgotten");
});

const PLAN = { id: "gpt-6.1-sol", provider: "openai-codex", name: "GPT-6.1 Sol", reasoning: true, engineDefault: true, subscription: true };
const APIS = [
  { id: "deepseek-v4-pro", provider: "deepseek", name: "DeepSeek V4 Pro", reasoning: true, contextWindow: 1_000_000 },
  { id: "glm-5.3", provider: "zai", name: "GLM 5.3", reasoning: true, contextWindow: 200_000 },
];
/** Two things in one line, so the rules leave it as typed, on today. */
const ASKS = {
  zh: { line: WORDS.zh.line, next: "交房租", dinner: "在 Juniper 吃晚餐", ask: "换 API 再读？费用算在那边。", go: "用它读", again: "再读一次", look: "看看", card: "接着答", written: /「在 Juniper 吃晚餐」记在.+18:15，也进了日历/ },
  en: { line: WORDS.en.line, next: "Pay the rent", dinner: "Dinner at Juniper", ask: "Read it with an API? That account is charged.", go: "Read with it", again: "Read again", look: "Look", card: "Answer with it", written: /“Dinner at Juniper” → .+18:15, and in the calendar/ },
};

/** A home node whose own model has no quota left: a line is read only by an API that is not `broke`. `asked`: what each
 * turn was sent to. */
async function outOfQuota(t, { locale, models = [PLAN, ...APIS], broke = [] }) {
  const { serve } = throwawayWorld(t, "line-api"), asks = ASKS[locale], asked = [];
  let world;
  const { home, base } = await serve({ modules: [todoModule, calendarModule], engine: {
    models: async () => models,
    submit: async (request) => {
      asked.push(request.model);
      if (!request.model || broke.includes(request.model)) throw new EngineError("quota_spent");
      const { run } = getRun(world, request.turn);
      const steps = [{ op: "calendar.add", preview: asks.dinner, input: { account: "zirma", calendarId: "zirma", calendar: "Zirma", title: asks.dinner, when: { start: at(second, "18:15"), end: at(second, "20:15") }, eventId: "event0123456789abcdefghij04" } }];
      withCoreContext({ actor: "alfred", run: { id: run.id, owner: run.leaseOwner } }, () => {
        const proposal = openProposal(world, { title: asks.dinner, summary: "", steps, conversationId: run.conversationId });
        todoModule.proposed(world, { id: proposal.id, steps, replaced: [] });
      });
      return { reply: "ok" };
    },
  } });
  world = home.world;
  updateSettings(world, { locale, firstRunAt: new Date().toISOString() });
  await home.syncModule("calendar");
  const browser = await chrome(t);
  const open = async (width) => {
    const phone = width < 600, page = await browser.newPage({ viewport: { width, height: 860 }, locale: locale === "zh" ? "zh-CN" : "en-US", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    page.setDefaultTimeout(8000);
    const say = async (words) => {
      const field = page.locator(".ask-form [role=combobox]");
      if (phone && !(await field.isVisible())) await page.locator(".dock-zirma").click();
      await field.fill(words);
      await field.press("Enter");
    };
    const shoot = async (name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/line-api-${name}-${locale}-${width}.png` }); } };
    return { page, say, shoot };
  };
  return { asks, asked, base, open, events: () => world.db.prepare("SELECT title, starts FROM calendar_own ORDER BY starts").all().map((event) => [event.title, event.starts]) };
}

/** The offer's own parts on top of each other or of the row's, and anything past the window. */
const looks = (row) => row.evaluate((root) => {
  const parts = [...root.querySelectorAll("b, .today-text > span, .today-note, .today-when, .today-go, .todo-slip-what, .todo-slip .pick, .todo-slip .keep-drop button, .todo-title")].filter((el) => el.checkVisibility())
    .flatMap((el) => [...el.getClientRects()].map((box) => ({ name: el.textContent, box }))).filter(({ box }) => box.width && box.height);
  const meet = ({ box: a }, { box: b }) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return { overlaps: parts.flatMap((a, n) => parts.slice(n + 1).filter((b) => meet(a, b)).map((b) => `${a.name} | ${b.name}`)), wide: [...root.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).length };
});

for (const [locale, width] of [["zh", 390], ["en", 320], ["zh", 1180], ["en", 1180]]) test(`out of quota: the row asks about another API, and reads with it once pressed (${locale}, ${width}px)`, async (t) => {
  const { asks, asked, base, open, events } = await outOfQuota(t, { locale });
  const { page, say, shoot } = await open(width);
  await page.goto(`${base}/#p=todo.list`);
  await page.locator(".ask, .dock-zirma").first().waitFor();
  await say(asks.line);
  const todo = page.locator("li", { hasText: asks.line }).filter({ hasText: asks.ask }).first();
  await todo.waitFor();
  assert.deepEqual(await looks(todo), { overlaps: [], wide: 0 });
  await shoot("todos");

  await page.goto(`${base}/#p=core.today`);
  const row = page.locator(".today-row", { hasText: asks.line });
  await row.getByText(asks.ask, { exact: true }).waitFor();
  await row.getByRole("button", { name: asks.again }).waitFor();
  assert.equal(await row.locator(".choice-short").textContent(), "DeepSeek V4 Pro", "one is named");
  assert.deepEqual(await looks(row), { overlaps: [], wide: 0 });
  // However long the words are, why they were not read is in sight.
  assert.ok(await row.locator(".today-note").evaluate((note) => { const box = note.getBoundingClientRect(); return note.closest("button").getBoundingClientRect().bottom >= box.bottom - 1 && document.elementsFromPoint(box.left + 4, box.top + box.height / 2).includes(note); }));
  await shoot("today");
  // Another can be picked, APIs only, and picking it sends nothing.
  await row.locator(".pick").click();
  assert.deepEqual(await page.getByRole("option").allTextContents(), ["DeepSeek V4 Pro · deepseek", "GLM 5.3 · zai"]);
  await page.getByRole("option", { name: /^GLM 5\.3/ }).click();
  assert.equal(await row.locator(".choice-short").textContent(), "GLM 5.3");
  assert.deepEqual([asked, events()], [[undefined], []], "nothing went to an API yet");

  await row.getByRole("button", { name: asks.go, exact: true }).click();
  await page.locator(".tell span").getByText(asks.written).waitFor();
  await row.waitFor({ state: "detached" });
  assert.deepEqual(asked, [undefined, "zai/glm-5.3"], "the same words, once, by the one picked");
  assert.deepEqual(events(), [[asks.dinner, `${second}T18:15`]]);

  // The next line is the user's own model's, which still has nothing left: it is asked about again.
  await say(asks.next);
  await page.locator(".today-row", { hasText: asks.ask }).locator(".choice-short", { hasText: "GLM 5.3" }).waitFor();
  assert.deepEqual(asked, [undefined, "zai/glm-5.3", undefined], "no line goes to an API by itself");
});

test("an API with no quota either is not named again; with none left, or none connected, nothing is asked", async (t) => {
  const first = await outOfQuota(t, { locale: "en", broke: ["deepseek/deepseek-v4-pro", "zai/glm-5.3"] });
  const { page, say } = await first.open(1180), { asks } = first;
  await page.goto(`${first.base}/#p=core.today`);
  await say(asks.line);
  const row = page.locator(".today-row", { hasText: asks.line }), go = row.getByRole("button", { name: asks.go, exact: true });
  await row.locator(".choice-short", { hasText: "DeepSeek V4 Pro" }).waitFor();
  await go.click();
  await row.locator(".choice-short", { hasText: "GLM 5.3" }).waitFor();
  assert.deepEqual(first.asked, [undefined, "deepseek/deepseek-v4-pro"]);
  // Read again without saying by which: the user's own model, never the API it was moved to.
  await row.getByRole("button", { name: asks.again }).click();
  await row.locator(".choice-short", { hasText: "DeepSeek V4 Pro" }).waitFor();
  assert.deepEqual(first.asked, [undefined, "deepseek/deepseek-v4-pro", undefined]);

  const none = await outOfQuota(t, { locale: "en", models: [PLAN] });
  const other = await none.open(1180);
  const listed = other.page.waitForResponse((response) => new URL(response.url()).pathname === "/api/models");
  await other.page.goto(`${none.base}/#p=core.today`);
  await other.say(asks.line);
  const alone = other.page.locator(".today-row", { hasText: asks.line });
  await alone.getByRole("button", { name: asks.again }).waitFor();
  await listed;
  await other.page.waitForTimeout(300);
  assert.equal(await alone.getByText(asks.ask).count(), 0);
  assert.equal(await alone.locator(".today-below").isVisible(), false, "and it leaves no gap");
});

test("out of quota on the calendar: the line at the foot opens the card that asks the same", async (t) => {
  const { asks, asked, base, open, events } = await outOfQuota(t, { locale: "zh" });
  const { page, say, shoot } = await open(1180);
  await page.goto(`${base}/#p=calendar.week`);
  await page.locator(".calendar .cal-bar").waitFor();
  await say(asks.line);
  await page.locator(".tell").getByRole("button", { name: asks.look }).click();
  const card = page.locator(".ask-card");
  await card.locator(".failure-offer .choice-short", { hasText: "DeepSeek V4 Pro" }).waitFor();
  await shoot("calendar");
  assert.deepEqual(asked, [undefined]);
  await card.getByRole("button", { name: asks.card, exact: true }).click();
  // Said outright, so it goes straight in from here too, and the foot says so.
  await page.locator(".tell span").getByText(asks.written).waitFor();
  await shoot("calendar-read");
  assert.deepEqual(asked, [undefined, "deepseek/deepseek-v4-pro"]);
  assert.deepEqual(events(), [[asks.dinner, `${second}T18:15`]]);
});
