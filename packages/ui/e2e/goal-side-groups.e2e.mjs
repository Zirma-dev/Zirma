/** The side of an open goal where there is much in it (docs/design/desk.md §17.1), in a browser. The links in groups of the
 * user's: made from ＋ and from a link's ···, filled by dragging and by an address from elsewhere, renamed, put in order,
 * folded, let go and brought back, and after a reload as they were, as the overview's file says. A page taken from elsewhere
 * with the pages under it, which are only looked at there. And where the window is too low for all of it, the side scrolls
 * as one, wherever the pointer is in it, with the row of what is opened brought into view. In Chinese and English, light
 * and dark, wide and with the side folded into a drawer; nothing overlaps. Run with Chrome installed and ZIRMA_UI_DIR
 * pointing at a Vite build. */
import assert from "node:assert/strict";
import test from "node:test";
import { goalWorld, SITES } from "./goalWorld.mjs";

const SAID = {
  zh: {
    add: "添加链接", group: "新分组", name: "分组的名字", moveTo: "移到", none: "不分组", rename: "改名", up: "上移", down: "下移", remove: "去掉分组", undo: "撤销", taken: "已经有", take: "从这个主题拿掉",
    course: "课程网站", tools: "常用工具", again: "斯坦福的课", beside: "放在旁边", under: "多元链式法则", deeper: "雅可比矩阵",
  },
  en: {
    add: "Add a link", group: "New group", name: "The group's name", moveTo: "Move to", none: "No group", rename: "Rename", up: "Move up", down: "Move down", remove: "Remove the group", undo: "Undo", taken: "already", take: "Take out of this folder",
    course: "Course sites", tools: "Tools I use", again: "The Stanford course", beside: "Put beside", under: "The chain rule with many variables", deeper: "Jacobian matrices",
  },
};
const NEW = "https://tools.example.org/board";

for (const [locale, width, colorScheme] of [["zh", 1360, "light"], ["en", 1360, "dark"], ["zh", 820, "light"], ["en", 820, "light"]]) {
  const where = `(${locale}, ${width}px, ${colorScheme})`;
  test(`the links of a goal are put in groups by the user, each a name that folds ${where}`, async (t) => {
    const world = await goalWorld(t, { locale, width, colorScheme, shots: "goal-side-groups" }), said = SAID[locale];
    const { page, w, group, becomes, choose, row, tidy, shot } = world, [scratch, pictures, lecture] = w.links;
    const links = () => group(w.linksIn), head = page.locator(`.gl-group[aria-label="${w.linksIn}"] .gl-group-h`);
    const written = () => world.kept().filter((line) => line.startsWith("http") && !line.endsWith("| pin")).map((line) => line.split(" ")[0]);
    const groups = () => world.file(world.inFolder(w.overviewPage)).split("\n").filter((line) => line.startsWith("group: ")).map((line) => line.slice(7));
    const field = page.getByRole("textbox", { name: said.name });
    const called = async (name) => { await field.fill(name); await field.press("Enter"); await field.waitFor({ state: "detached" }); };
    await world.go();
    await page.locator(".ov").first().waitFor();
    await world.side();
    await becomes(links, [scratch, pictures]);

    // ＋ begins one: its name is written at the end of the links, and it stays with nothing in it.
    await head.getByRole("button", { name: said.add }).click();
    await page.getByRole("button", { name: said.group, exact: true }).click();
    await called(said.course);
    await becomes(links, [scratch, pictures, said.course]);
    await becomes(groups, [said.course]);
    // A link dragged onto its name goes in; dragged before another, it goes there.
    await world.drag(row(pictures), row(said.course));
    await becomes(links, [scratch, said.course, pictures]);
    await world.drag(row(scratch), row(pictures), [0.5, 0.1], () => tidy("held over a link"));
    await becomes(links, [said.course, scratch, pictures]);
    await becomes(written, [SITES[0], SITES[1]]);
    // From its ···, into one that is not there yet; the name of one there is puts it in that one.
    await world.menu(row(pictures));
    assert.deepEqual((await page.locator("[role=menuitem]").allTextContents()).slice(-2), [said.none, said.group]);
    await tidy("a link's menu");
    await shot("1-menu");
    await choose(said.group);
    await called(said.tools);
    await becomes(links, [said.course, scratch, said.tools, pictures]);
    await world.menu(row(pictures));
    await choose(said.group);
    await called(said.course);
    await becomes(links, [said.course, scratch, pictures, said.tools]);
    // An address from elsewhere goes where it is let go: on a group's name, into it.
    await world.dropFrom(`.gl-group[aria-label="${w.linksIn}"] .nt-node:last-of-type`, { url: NEW });
    await becomes(async () => (await links()).length, 5);
    await becomes(written, [SITES[0], SITES[1], NEW]);
    // ＋ on a group's own row: one from Links goes straight into it.
    await row(said.course).hover();
    await row(said.course).getByRole("button", { name: said.add }).click();
    await page.locator(".gl-pick-row", { hasText: lecture }).click();
    await becomes(async () => (await links()).slice(0, 4), [said.course, scratch, pictures, lecture]);
    await page.keyboard.press("Escape");
    await world.side();
    await tidy("two groups");
    await shot("2-groups");

    // The group's ···: another name, not one that is taken; its place; folded, it alone says what is out in it.
    await world.menu(row(said.tools));
    assert.deepEqual(await page.locator("[role=menuitem]").allTextContents(), [said.rename, said.up, said.remove]);
    await choose(said.rename);
    await called(said.course);
    await page.locator(".tell", { hasText: said.taken }).waitFor();
    await world.menu(row(said.tools));
    await choose(said.up);
    await becomes(groups, [said.tools, said.course]);
    await world.menu(row(said.course));
    await choose(said.rename);
    assert.equal(await field.inputValue(), said.course);
    await called(said.again);
    await becomes(groups, [said.tools, said.again]);
    await row(said.again).locator(".nt-tw").click();
    await becomes(async () => (await links()).at(-1), said.again);
    await page.reload();
    await page.locator(".ov").first().waitFor();
    await world.side();
    await becomes(async () => (await links()).at(-1), said.again, "folded, and after a reload too");
    await row(said.again).locator(".nt-node-main").click();
    await becomes(async () => (await links()).slice(-4), [said.again, scratch, pictures, lecture]);

    // Out again: by the heading, and from the menu. Let go, its links stay; brought back, they are in it.
    await world.drag(row(pictures), head);
    await becomes(async () => (await links())[0], pictures);
    await world.menu(row(lecture));
    await choose(said.none);
    await becomes(async () => (await links()).slice(0, 2), [pictures, lecture]);
    await world.menu(row(said.again));
    await choose(said.remove);
    await becomes(groups, [said.tools]);
    await becomes(async () => (await links()).slice(0, 3), [pictures, lecture, scratch]);
    await tidy("one let go");
    await page.locator(".tell").getByRole("button", { name: said.undo }).click();
    await becomes(groups, [said.tools, said.again]);
    await becomes(async () => (await links()).slice(-2), [said.again, scratch]);
    // A link's own removal, taken back: in its group again.
    await world.menu(row(scratch));
    await choose(said.take);
    await becomes(async () => (await links()).at(-1), said.again);
    await page.locator(".tell").getByRole("button", { name: said.undo }).last().click();
    await becomes(async () => (await links()).slice(-2), [said.again, scratch]);
    assert.deepEqual(world.broke, []);
  });

  test(`a page from elsewhere unfolds to the pages under it, which are only looked at ${where}`, async (t) => {
    const world = await goalWorld(t, { locale, width, colorScheme, shots: "goal-side-groups" }), said = SAID[locale];
    const { page, w, group, becomes, row, tidy, shot } = world, notes = () => group(w.notes);
    await world.op("note.create", { parent: w.outside, title: said.under, body: `${w.sentence}\n` });
    await world.op("note.create", { parent: `${w.outside}/${said.under}`, title: said.deeper, body: `${w.sentence}\n` });
    await world.go();
    await page.locator(".ov").first().waitFor();
    await world.side();
    await becomes(async () => (await notes()).at(-1), w.outside);
    await row(w.outside).locator(".nt-tw").click();
    await becomes(async () => (await notes()).slice(-2), [w.outside, said.under]);
    assert.equal(await row(said.under).locator("[aria-haspopup=menu]").count(), 0, "nothing that changes it; beside what, with only the overview out?");
    await world.press(said.under);
    await world.folded();
    await world.sheet(said.under).waitFor();
    // Gone to by another way, the way to it unfolds; folded, the group says that it is in it.
    await world.go(`${world.goal}/n/${w.outside}/${said.under}/${said.deeper}`);
    await world.sheet(said.deeper).waitFor();
    await world.side();
    await becomes(async () => (await notes()).slice(-3), [w.outside, said.under, `${said.deeper}:current`]);
    await world.menu(row(said.under));
    assert.deepEqual(await page.locator("[role=menuitem]").allTextContents(), [said.beside]);
    await page.keyboard.press("Escape");
    const head = page.locator(`.gl-group[aria-label="${w.notes}"] .gl-group-h`);
    await head.locator("[aria-expanded]").first().click();
    assert.equal(await head.getAttribute("data-lit"), "true");
    await head.locator("[aria-expanded]").first().click();
    await tidy("its pages");
    await shot("3-lent");
    assert.deepEqual(world.broke, []);
  });

  test(`where there is more than the window holds, the side scrolls as one, wherever the pointer is in it ${where}`, async (t) => {
    const world = await goalWorld(t, { locale, width, colorScheme, shots: "goal-side-groups" }), said = SAID[locale];
    const { page, w, goal, becomes, tidy, shot } = world;
    const nth = (n) => `${w.papers} ${n}`;
    for (let n = 1; n <= 24; n++) await world.op("note.create", { parent: world.folder, title: nth(n), body: `${w.sentence}\n` });
    await world.op("goal.link_group_make", { id: goal, name: said.course });
    await world.op("goal.list_add", { id: goal, list: "kept", group: said.course, items: Array.from({ length: 24 }, (_, n) => ({ kind: "web", url: `https://site-${n + 1}.example.org/` })) });
    const side = page.locator(".gl-nav-scroll"), headings = page.locator(".gl-nav-scroll .gl-group-h"), at = () => side.evaluate((box) => Math.round(box.scrollTop));
    const scrolls = () => side.evaluate((box) => box.scrollHeight > box.clientHeight + 1);
    /** Whether all of it is between the edges of the side. */
    const seen = (one) => one.evaluate((row) => {
      const a = row.getBoundingClientRect(), b = row.closest(".gl-nav-scroll").getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    });
    /** Turned over the middle of it, down and back. */
    const turn = async (one, what) => {
      const { x, y, width: wide, height } = await one.boundingBox();
      await page.mouse.move(x + wide / 2, y + height / 2);
      await page.mouse.wheel(0, 200);
      await becomes(at, 200, `over ${what}`);
      await page.mouse.wheel(0, -200);
      await becomes(at, 0, `over ${what}, back`);
    };
    await world.go();
    await page.locator(".ov").first().waitFor();
    await world.side();
    await becomes(() => page.locator(".gl-kids .nt-node").count().then((rows) => rows > 48), true);
    assert.equal(await scrolls(), true);
    assert.equal(await page.locator(".gl-kids").evaluateAll((all) => all.some((box) => box.scrollHeight > box.clientHeight + 1)), false, "no group scrolls by itself");
    await turn(page.locator(".gl-nav-scroll .gl-row").first(), "the overview's row");
    await turn(headings.first(), "a heading");
    await turn(page.locator(".gl-kids .nt-node").nth(4), "a note");
    await tidy("a long side");
    await shot("4-long");
    // All the way down, to what is last in it.
    await page.mouse.wheel(0, 9000);
    await becomes(() => seen(headings.last()), true);
    await tidy("its end");
    await shot("5-end");
    // The row of what is opened is brought into view, wherever it is.
    await world.go(`${goal}/p/${nth(24)}`);
    await world.sheet(nth(24)).waitFor();
    await world.side();
    await becomes(() => page.locator(".gl-kids [data-current]").count(), 1);
    await becomes(() => seen(page.locator(".gl-kids [data-current]")), true);
    // So high that all of it fits: nothing scrolls.
    await page.setViewportSize({ width, height: 2400 });
    await becomes(scrolls, false);
    await tidy("a high window");
    assert.deepEqual(world.broke, []);
  });
}
