/** Run after npm run build:ui, with Chrome installed: node packages/ui/e2e/todo-board.e2e.mjs
 * The todo page on a real node, in English on a desktop and Chinese on a phone. The strip of days is on one line of
 * dots however full a day is, so every day ends at the same height. A board tile says a range's days once, and not
 * the day its lane names already. In the list a todo's area is a word that starts on its title's line. A todo's card
 * keeps its title and its facts on one left edge, with the line between two facts midway between them. The sources
 * panel keeps its groups further apart than a group's own parts.
 * A card dropped back on its own lane keeps its days; dropped on another, it takes that lane's day. The sources
 * panel says a refusal inside itself (on a phone it covers the page's own line) and keeps the word typed. Today's
 * timeline draws no deadline that passed before this hour; the list says that one is late. Screenshots go to SHOTS
 * when set. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSettings } from "@zirma/core";
import { todoModule } from "@zirma/module-todo";
import { chrome, throwawayWorld } from "./browser.mjs";

const shots = process.env.SHOTS?.replace(/\/$/, "");
const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const md = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

/** HTML5 drag and drop as the page hears it: dragstart on the card, dragover and drop on the lane. */
async function drag(page, source, target) {
  const data = await page.evaluateHandle(() => new DataTransfer());
  await source.dispatchEvent("dragstart", { dataTransfer: data });
  await target.dispatchEvent("dragover", { dataTransfer: data });
  await target.dispatchEvent("drop", { dataTransfer: data });
  await source.dispatchEvent("dragend", { dataTransfer: data });
}

for (const [locale, width] of [["en", 1180], ["zh", 390]]) {
  test(`the todo board, the sources panel and today's timeline (${locale}, ${width}px)`, async (t) => {
    const { serve } = throwawayWorld(t, "todo-board");
    const { base, home, op } = await serve({ modules: [todoModule] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const range = { title: "Move the old files", startDate: day(-1), due: day(3) };
    await op("todo.add", range);
    await op("todo.add", { title: "Call the bank", due: day(1), area: "work" });
    // A day with more todos than the strip has dots for.
    for (let n = 1; n <= 6; n++) await op("todo.add", { title: `Errand ${n}`, due: day(2) });
    // A deadline in the hour before this one, when today has one.
    const hour = new Date().getHours();
    if (hour >= 1) await op("todo.add", { title: "Passed at dawn", due: day(0), at: `${pad(hour - 1)}:00` });
    const browser = await chrome(t);
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(8000);
    const seen = [];
    page.on("pageerror", (error) => seen.push(error.message));
    const shoot = (name) => shots ? page.screenshot({ path: `${shots}/todo-${name}-${locale}-${width}.png` }) : undefined;

    await page.goto(base + "/#p=todo.list");
    await page.locator(".todo-byday li.todo", { hasText: "Call the bank" }).waitFor();
    if (width > 900 && hour >= 1) {
      const lines = await page.locator(".todo-tl .dl").allInnerTexts();
      assert.ok(!lines.some((text) => text.includes("Passed at dawn")), `a deadline that passed is not on the timeline: ${lines}`);
    }

    const cells = await page.locator(".todo-cell").evaluateAll((all) => all.filter((cell) => cell.offsetWidth > 0).map((cell) => ({ height: cell.offsetHeight, dots: cell.querySelectorAll(".dots i").length, row: cell.querySelector(".dots").offsetHeight })));
    assert.equal(new Set(cells.map((cell) => cell.height)).size, 1, `every day of the strip is as high as the next: ${JSON.stringify(cells)}`);
    assert.ok(cells.every((cell) => cell.row <= 6), `a day's dots are one row: ${JSON.stringify(cells)}`);
    assert.equal(Math.max(...cells.map((cell) => cell.dots)), 5, "four dots and one for the rest");

    // The area is a word among the facts: it starts where the title does, not a chip's padding further in.
    const bank = page.locator(".todo-byday li.todo", { hasText: "Call the bank" });
    const starts = await bank.evaluate((row) => [".todo-title", ".todo-meta .tag"].map((selector) => { const words = document.createRange(); words.selectNodeContents(row.querySelector(selector)); return words.getClientRects()[0].left; }));
    assert.ok(Math.abs(starts[0] - starts[1]) < 1, `the area starts on the title's line: ${starts}`);

    // The card: the title's words and every fact's start on one left edge, and the line between two facts is midway.
    await bank.locator(".todo-title").click();
    await page.locator(".todo-card").waitFor();
    const card = await page.locator(".todo-card").evaluate((element) => {
      const title = element.querySelector(".todo-card-title");
      const facts = [...element.querySelectorAll(".todo-fact")].map((fact) => ({ line: fact.getBoundingClientRect().top, said: fact.querySelector(":scope > :not(.ti)").getBoundingClientRect() }));
      return {
        lefts: [title.getBoundingClientRect().left + parseFloat(getComputedStyle(title).paddingLeft), ...facts.map((fact) => fact.said.left)],
        lines: facts.slice(1).map((fact, index) => [fact.line - facts[index].said.bottom, fact.said.top - fact.line - 1]),
      };
    });
    assert.ok(card.lefts.every((left) => Math.abs(left - card.lefts[0]) < 1), `the card's words start on one edge: ${card.lefts}`);
    assert.ok(card.lines.length > 0 && card.lines.every(([over, under]) => Math.abs(over - under) <= 1), `a line is midway between its facts: ${JSON.stringify(card.lines)}`);
    await shoot("card");
    await page.locator(".todo-card .icon-btn").click();
    await page.locator(".todo-card").waitFor({ state: "detached" });

    await page.locator(".todo-views button").nth(1).click();
    // The lane of tomorrow names the day: a tile in it does not say it again.
    const tomorrow = page.locator(".todo-lane", { hasText: "Call the bank" });
    const laneName = await tomorrow.locator("h3").evaluate((heading) => heading.firstChild.textContent.trim());
    const said = await tomorrow.locator(".todo-tile", { hasText: "Call the bank" }).innerText();
    assert.ok(laneName.length > 0 && !said.includes(laneName), `a tile does not repeat its lane's name (${laneName}): ${JSON.stringify(said)}`);
    const tile = page.locator(".todo-tile", { hasText: range.title });
    await tile.waitFor();
    const text = await tile.innerText();
    assert.equal(text.split(`${md(range.startDate)} – ${md(range.due)}`).length - 1, 1, `the range is said once: ${JSON.stringify(text)}`);
    await shoot("board");

    if (width > 900) {
      const lanes = page.locator(".todo-lane");
      let updates = 0;
      page.on("request", (request) => { if (request.url().includes("/api/ops/todo.update")) updates++; });
      await drag(page, tile, lanes.nth(0));
      await page.waitForTimeout(400);
      assert.equal(updates, 0, "dropped back on its own lane, it keeps its days");
      const moved = page.waitForResponse((response) => response.url().includes("/api/ops/todo.update"));
      await drag(page, tile, lanes.nth(1));
      await moved;
      await lanes.nth(1).locator(".todo-tile", { hasText: range.title }).waitFor();
      assert.equal(updates, 1);
    }

    await page.locator(".todo-sources > .chip").click();
    await page.route("**/api/ops/todo.sources", (route) => route.fulfill({ status: 400, json: { error: "Nope", code: "invalid" } }));
    // The day-off words are one line with their count until opened.
    assert.equal(await page.locator(".off-words").count(), 0);
    await page.locator(".todo-words-toggle").click();
    const field = page.locator(".off-words input");
    // The calendar and the day-off words are two groups: further from each other than the words' own parts.
    const room = await page.locator(".todo-sources-pop").evaluate((pop) => {
      const groups = [...pop.querySelectorAll(":scope > .todo-source")];
      const parts = [...groups[1].children].map((part) => part.getBoundingClientRect());
      return { between: groups[1].getBoundingClientRect().top - groups[0].getBoundingClientRect().bottom, inside: Math.max(...parts.slice(1).map((part, index) => part.top - parts[index].bottom)) };
    });
    assert.ok(room.inside > 0 && room.between >= 1.5 * room.inside, `groups stand apart: ${JSON.stringify(room)}`);
    await field.fill("Sabbatical");
    await field.press("Enter");
    const problem = page.locator(".todo-sources-pop .problem[role=alert]");
    await problem.waitFor();
    assert.equal(await field.inputValue(), "Sabbatical", "the word stays, to try again");
    assert.equal(await page.locator(".todos > .problem").count(), 0, "said in the panel, not under the add bar it covers");
    const line = await problem.boundingBox(), pop = await page.locator(".todo-sources-pop").boundingBox();
    assert.ok(line.x >= pop.x && line.x + line.width <= pop.x + pop.width + 1 && line.y + line.height <= pop.y + pop.height + 1, "inside the panel");
    await shoot("sources-refused");
    await page.unroute("**/api/ops/todo.sources");
    await field.press("Enter");
    await problem.waitFor({ state: "detached" });
    await page.locator(".off-word", { hasText: "Sabbatical" }).waitFor();
    assert.equal(await field.inputValue(), "");
    assert.deepEqual(seen, []);
  });
}
