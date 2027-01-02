/** What goes once an account is disconnected (docs/design/google-mcp.md §9), of all that Zirma wrote knowing something of
 * it, with every module there is: what the user lets go of leaves no word behind, what was there before says again what
 * it said, what they keep or have written in since is theirs, and of what they were not shown nothing is settled. The
 * account, the events and the pages are made up. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createAutomation, listAreas, listAutomations, listPreferences, noteAccountRead, updateAutomation, type World } from "@zirma/core";
import { listEvents } from "@zirma/module-calendar";
import { listGoals } from "@zirma/module-goals";
import { listClips, listPlaces, listTopics, pinPlace, saveClip, updateClip, updatePlace } from "@zirma/module-links";
import { addTodo, listTodos, updateTodo } from "@zirma/module-todo";
import { LISTED, ME, open, OTHER, readAll, WORD, writeAll, type Call } from "./guarded.ts";

const marks = (world: World) => ["core_account_things", "core_account_shown"].flatMap((table) => world.db.prepare(`SELECT ref FROM ${table}`).all().map((row) => row.ref as string));
const disconnect = async ({ home }: ReturnType<typeof open>, { take = [], keep = [] }: { take?: string[]; keep?: string[] }) => {
  const { stayed, finish } = home.forgetter.forget(ME, { pages: true, decided: true, take, keep });
  await finish();
  return stayed.map(({ ref }) => ref);
};
/** Every table with a row that still says it, and every file whose name or text does. */
function places({ world, notes }: ReturnType<typeof open>): string[] {
  const { root } = notes.library(world).library;
  return [
    ...world.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name as string)
      .filter((table) => world.db.prepare(`SELECT * FROM "${table}"`).all().some((row) => JSON.stringify(row).includes(WORD))),
    ...readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name))
      .filter((path) => path.includes(WORD) || readFileSync(path, "utf8").includes(WORD)).map((path) => path.slice(root.length + 1)),
  ];
}
const idsIn = (world: World) => ({ todo: listTodos(world)[0].id, automation: listAutomations(world)[0].id });

test("kept by the user, all of it is theirs, and told to any model", async (t) => {
  const all = open(t), { world, turn, home } = all, made = await writeAll(all), { wrote } = home.forgetter.kept(ME);
  const before = places(all).filter((place) => !place.startsWith("core_"));
  assert.deepEqual(await disconnect(all, { keep: wrote.map(({ ref }) => ref) }), []);
  assert.deepEqual([marks(world), home.forgetter.kept(ME).wrote], [[], []]);
  assert.deepEqual(places(all).filter((place) => !place.startsWith("core_")), before);
  let found = new Map<string, string>();
  const { run } = await turn(OTHER, async (call) => { found = await readAll(call, made, idsIn(world)); });
  assert.equal(run.state, "completed");
  for (const name of ["todo_list {}", "link_list {}", "note_list {}", "goal_list {}", "automation_list {}", "area_list {}"]) assert.match(found.get(name)!, new RegExp(WORD), name);
});

test("let go of, none of it is left anywhere: what Zirma made is gone, what it changed is as it was", async (t) => {
  const all = open(t), { world, turn, notes, home } = all, made = await writeAll(all), { wrote } = home.forgetter.kept(ME);
  // Everything that says it is listed, by a name the user knows it by; what they said themself is marked so.
  const kinds = new Set(wrote.map(({ ref }) => ref.slice(0, ref.indexOf(":"))));
  assert.deepEqual([...kinds].sort(), ["area", "automation", "calendar", "goal", "link", "link-topic", "note", "preference", "todo"]);
  assert.ok(wrote.every(({ title }) => title));
  assert.deepEqual(wrote.filter(({ said }) => said).map(({ title }) => title), [`The user has lunch with ${WORD} on Fridays`]);

  const mine = wrote.flatMap(({ ref, said }) => (said ? [ref] : []));
  assert.deepEqual(await disconnect(all, { take: wrote.flatMap(({ ref, said }) => (said ? [] : [ref])), keep: mine }), []);
  assert.deepEqual([marks(world), home.forgetter.kept(ME).wrote], [[], []]);
  assert.deepEqual([
    listTodos(world).map((todo) => todo.title), listClips(world).map((clip) => [clip.title, clip.note ?? "", clip.topicId ?? ""]).sort(), listPlaces(world).filter((place) => place.url.includes("pinned.example")), listTopics(world).filter((topic) => topic.name.includes(WORD)),
    listEvents(world, "0000-01-01", "9999-12-31"), listAutomations(world).filter((one) => one.goal?.includes(WORD)), listAreas(world).filter((area) => area.name.includes(WORD)), listPreferences(world),
  ], [["Water the plants"], [["Good soil", "", ""], ["Raised beds", "", ""]], [], [], [], [], [], []]);
  const text = (page: string) => notes.library(world).library.read(page)?.text;
  for (const page of ["Recipes", "Journal", "Errands"]) assert.equal(text(page), `The user's own words on ${page}.\n`);
  assert.deepEqual(listGoals(world).map((goal) => [goal.name, goal.sentence]).sort(), [["Garden", ""], ["Piano", "Play one piece by heart"]]);
  // What the user said in the chat is theirs, and so is what they said of themself there and asked to be remembered.
  const left = places(all);
  assert.deepEqual(left.filter((place) => !/^(core_(runs|events|conversations|recall\w*)|note_\w+|zirma_notes\/About you\.md)$/.test(place)), [], "only their own message, and the line they said");
  for (const row of world.db.prepare("SELECT * FROM core_events").all()) assert.ok(!JSON.stringify(row).includes(WORD) || /conversation|run\.|note\./.test(row.kind as string), JSON.stringify(row));

  let found = new Map<string, string>();
  const { run, request } = await turn(OTHER, async (call) => { found = await readAll(call, made, { ...idsIn(world) }); });
  assert.equal(run.state, "completed");
  const own = /before the day we meet Quillfeather for lunch|The user has lunch with Quillfeather on Fridays \(from a chat/;
  for (const [name, said] of [...found, ["instructions", request.instructions]]) for (const line of said.split("\n")) assert.ok(!line.includes(WORD) || own.test(line), `${name}: ${line}`);
});

test("what the user was not shown is settled by nobody: it stays, and is told to the same services as before", async (t) => {
  const all = open(t), { world, turn, home } = all;
  await turn(LISTED, async (call) => { noteAccountRead(world, ME, true); for (const title of ["Call", "Ask", "Write to"]) await call("todo_add", { title: `${title} ${WORD}` }); });
  const ref = (title: string) => home.forgetter.kept(ME).wrote.find((one) => one.title.startsWith(title))!.ref, [call, ask, write] = ["Call", "Ask", "Write"].map(ref);
  assert.deepEqual(await disconnect(all, { take: [call], keep: [ask] }), []);
  assert.deepEqual(marks(world), [write]);
  let said = "";
  await turn(OTHER, async (tell) => { said = await tell("todo_list"); });
  assert.match(said, new RegExp(`Ask ${WORD}`));
  assert.doesNotMatch(said, /Call|Write to/);
});

test("what was there before says again what it said, and what the user has given words since is theirs", async (t) => {
  const all = open(t), { world, turn, notes, op, accept, home } = all;
  const pair = ["one", "two"];
  const todos = pair.map((name) => addTodo(world, { title: `Water bed ${name}` }).todo.id), clips = pair.map((name) => saveClip(world, { url: `https://garden.example/${name}`, title: `Bed ${name}`, note: `On ${name}` }).clip.id);
  const jobs = pair.map((name) => createAutomation(world, { name: `Watch ${name}`, goal: `Look at bed ${name}`, schedule: { at: "08:00", days: [1, 2, 3, 4, 5, 6, 7] } }).id);
  const events = pair.map((name, nth) => { op("calendar.add", { account: "zirma", calendarId: "zirma", calendar: "Zirma", title: `Dig ${name}`, eventId: `event00${nth}`, when: { start: `2027-02-0${nth + 2}T10:00:00.000Z`, end: `2027-02-0${nth + 2}T11:00:00.000Z` } }); return listEvents(world, "0000-01-01", "9999-12-31").find((event) => event.title === `Dig ${name}`)!.id; });
  for (const name of pair) notes.create(world, { parent: null, title: `Bed ${name}`, text: `My words on ${name}.\n` });
  // A site of the user's that Zirma pins again has no words of it.
  const { place } = pinPlace(world, { url: "https://mine.example/", title: "My own site" });
  updatePlace(world, place.id, { pinned: false });

  const change = async (call: Call, nth: number) => {
    await call("todo_update", { id: todos[nth], newTitle: `Water for ${WORD}` });
    await call("link_update", { id: clips[nth], note: `For ${WORD}` });
    await call("automation_update", { id: jobs[nth], goal: `Look for ${WORD}` });
    for (const [tool, params] of [["calendar_change", { event: events[nth], title: `Dig with ${WORD}` }], ["note_move", { page: `Bed ${pair[nth]}`, title: `Bed ${pair[nth]} for ${WORD}` }]] as const) {
      assert.doesNotMatch(await call("propose", { title: "x", summary: "y", calls: [{ tool, params }] }), /cannot be proposed|^Not /);
    }
  };
  const told = await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    assert.doesNotMatch(await call("link_pin", { url: "https://mine.example/" }), /^Not /);
    await change(call, 0);
    await change(call, 1);
  });
  assert.equal(told.run.state, "completed", JSON.stringify(told.run.outcome));
  accept(told.conversation);
  assert.ok(listEvents(world, "0000-01-01", "9999-12-31").every((event) => event.title.includes(WORD)));
  // The second of each has the user's own words by now.
  updateTodo(world, { id: todos[1] }, { title: "Mine now" });
  updateClip(world, clips[1], { note: "Mine now" });
  updateAutomation(world, jobs[1], { goal: "Mine now" });
  op("calendar.edit", { account: "zirma", id: events[1], title: "Mine now" });
  op("note.move", { id: `Bed two for ${WORD}`, title: "Mine now" });

  const { wrote } = home.forgetter.kept(ME);
  assert.ok(!wrote.some(({ title }) => title === "My own site"));
  const stayed = await disconnect(all, { take: wrote.map(({ ref }) => ref) });
  assert.ok(stayed.every((ref) => [`todo:${todos[1]}`, `link:${clips[1]}`, `automation:${jobs[1]}`].includes(ref)), JSON.stringify(stayed));
  assert.deepEqual([
    todos.map((id) => listTodos(world).find((todo) => todo.id === id)?.title), clips.map((id) => listClips(world).find((clip) => clip.id === id)?.note), jobs.map((id) => listAutomations(world).find((one) => one.id === id)?.goal),
    listEvents(world, "0000-01-01", "9999-12-31").map((event) => event.title).sort(), ["Bed one", "Mine now"].map((page) => notes.library(world).library.read(page)?.text), listPlaces(world).some((one) => one.url === place.url),
  ], [["Water bed one", "Mine now"], ["On one", "Mine now"], ["Look at bed one", "Mine now"], ["Dig one", "Mine now"], pair.map((name) => `My words on ${name}.\n`), true]);
  // An event they changed is not asked about (modules/calendar own.ts), so it is told to the same services as before.
  assert.deepEqual(marks(world), [`calendar:zirma:${events[1]}`]);
  // Only the history of what they changed has the words still: the log, and the page by the name it had in between.
  const logged = world.db.prepare("SELECT * FROM core_events").all().filter((row) => JSON.stringify(row).includes(WORD)), history = world.db.prepare("SELECT * FROM note_history").all().filter((row) => JSON.stringify(row).includes(WORD));
  assert.deepEqual([places(all), [...new Set(history.map((row) => row.page))]], [["core_events", "note_history"], ["Mine now"]]);
  for (const row of logged) assert.doesNotMatch(JSON.stringify(row), /Bed one|bed one|Dig one/);
});

test("what the user said of themself is asked about line by line, and goes only on their word; a name given twice goes back to the first, in the links to it too", async (t) => {
  const all = open(t), { world, turn, notes, accept, home } = all;
  for (const [title, text] of [["Errands", "My errands.\n"], ["Journal", "See [[Errands]] today.\n"]]) notes.create(world, { parent: null, title, text });
  const said = `I have lunch with ${WORD} every week`;
  const told = await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    for (const [fact, quote] of [[`The user has lunch with ${WORD} every week`, said], ["The user grows soup herbs", "I grow soup herbs"]]) assert.match(await call("note_remember", { fact, quote }), /^Noted/);
    await call("propose", { title: "x", summary: "y", calls: [{ tool: "note_move", params: { page: "Errands", title: `Errands for ${WORD}` } }] });
  }, { goal: `${said}. I grow soup herbs.` });
  accept(told.conversation);
  await turn(LISTED, async (call) => { await call("propose", { title: "x", summary: "y", calls: [{ tool: "note_move", params: { page: `Errands for ${WORD}`, title: `${WORD}'s errands` } }] }); }, { conversationId: told.conversation });
  accept(told.conversation);
  const { library } = notes.library(world), about = "zirma_notes/About you";
  assert.match(library.read("Journal")!.text, new RegExp(`\\[\\[${WORD}'s errands`));

  const { wrote } = home.forgetter.kept(ME), lines = wrote.filter((one) => one.said);
  assert.deepEqual(lines.map(({ title }) => title).sort(), ["The user grows soup herbs", `The user has lunch with ${WORD} every week`]);
  const [herbs, lunch] = ["herbs", "lunch"].map((word) => lines.find(({ title }) => title.includes(word))!.ref);
  assert.deepEqual(await disconnect(all, { take: wrote.map(({ ref }) => ref).filter((ref) => ref !== herbs), keep: [herbs] }), []);
  assert.deepEqual([library.read("Errands")?.text, library.read("Journal")?.text, marks(world), places(all).filter((place) => !/^core_|^note_/.test(place))], ["My errands.\n", "See [[Errands]] today.\n", [], []]);
  assert.match(library.read(about)!.text, /grows soup herbs/);
  assert.ok(!home.forgetter.kept(ME).wrote.some(({ ref }) => ref === lunch));
  const { request } = await turn(OTHER, async () => {});
  assert.match(request.instructions, /grows soup herbs/);
  assert.doesNotMatch(request.instructions, new RegExp(WORD));
});
