/** What a run wrote after it was told something of a connected account (docs/design/google-mcp.md §3) stays with the AI
 * services that may be told of it, wherever it wrote: every tool that writes is called with one word of the account's in
 * all its words, and no tool and no instructions give that word to a model on another service. The accounts, the events
 * and the pages are made up. */
import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { getRun, isGuarded, listAutomations, listOpenProposals, noteAccountRead, runAutomationNow, type AiService } from "@zirma/core";
import { ServiceError, type GoogleSession, type ServicesNow } from "@zirma/module-kit";
import { listGoals } from "@zirma/module-goals";
import { clipsWithPaths, recordPage, saveClip } from "@zirma/module-links";
import { indexLibrary, setCompile } from "@zirma/module-notes";
import { parsePage, taskRef } from "@zirma/module-notes/markdown";
import { addFromNote, listTodos } from "@zirma/module-todo";
import { ASSISTANT_PROFILE, profiles } from "../src/profiles.ts";
import { LISTED, ME, open, OTHER, readAll, WORD, writeAll } from "./guarded.ts";

test("what a run told of an account wrote, with any tool, is not read by a model on a service that may not be told of it", async (t) => {
  const all = open(t), { world, turn } = all;
  const made = await writeAll(all);
  // A tool that is new writes here too, or is in this list for a reason: it writes no words of its own, or only asks.
  const wordless = ["ask_user", "goal_detach", "goal_offer", "goal_tidy", "note_forget", "note_offer", "preference_remove", "session_handoff", "show_view", "todo_complete", "todo_delete", "todo_suggest", "todo_take_back", "link_remove"];
  const reads = new Set(["todo_list", "calendar_list", "mail_list", "mail_read", "link_list", "note_search", "note_read", "note_list", "goal_look", "goal_list", "goal_hands", "goal_read", "goal_web", "automation_list", "automation_update", "area_list", "chat_search", "chat_read", "session_list", "web_search", "web_fetch"]);
  const offered = profiles(world, all.modules)[ASSISTANT_PROFILE]!.tools.map((tool) => tool.name);
  assert.deepEqual(offered.filter((name) => !made.wrote.has(name) && !wordless.includes(name) && !reads.has(name)), [], "a tool that writes and is not tried here");

  const ids = { todo: listTodos(world).find((todo) => todo.title.startsWith("Call"))!.id, automation: listAutomations(world).find((one) => one.name?.includes(WORD))!.id };
  let found = new Map<string, string>();
  const look = async (service: AiService, asked: Parameters<typeof turn>[2] = {}) => {
    found = new Map();
    const answer = await turn(service, async (call) => { found = await readAll(call, made, ids); }, asked);
    assert.equal(answer.run.state, "completed", JSON.stringify(answer.run.outcome));
    return answer;
  };
  const leaks = () => [...found].filter(([, said]) => said.includes(WORD)).map(([name, said]) => `${name}: ${said.split("\n").filter((line) => line.includes(WORD)).join(" | ")}`);

  const elsewhere = await look(OTHER);
  assert.deepEqual(leaks(), []);
  assert.doesNotMatch(elsewhere.request.instructions, new RegExp(WORD));
  assert.ok(!isGuarded(world, elsewhere.conversation), "it was told nothing, so it may go on anywhere");
  // What the user wrote themself is there as ever, and that there is more is said.
  assert.match(found.get("note_list {}")!, /Raised|Recipes|not shown to you/);
  assert.match(found.get(`goal_read ${JSON.stringify({ goal: made.goal })}`)!, /Garden.*[\s\S]*more things on this goal not shown to you/);
  assert.match(found.get(`goal_list {}`)!, /Piano: Play one piece by heart/);
  assert.match(found.get("link_list {}")!, /Good soil/, "filed by Zirma, and still the user's words");
  assert.match(found.get(`goal_list {}`)!, /Garden: \(not shown to you/);

  // In a chat of the goal's own, about a page nothing was written in: its instructions speak of the goal.
  const inGoal = await look(OTHER, { context: { view: "goal.home", title: "Goals", summary: "Garden", open: { id: `${made.folder}/Seeds`, containerId: made.goal }, things: "note" } });
  assert.deepEqual(leaks(), []);
  assert.match(inGoal.request.instructions, /begun in one of the user's long-term goals, “Garden”/);
  assert.doesNotMatch(`${inGoal.request.opening}\n${inGoal.request.instructions}`, new RegExp(WORD));

  // A service on the list is told all of it, and its conversation is then kept to the list as well.
  const listed = await look(LISTED);
  const told = [...found].filter(([, said]) => said.includes(WORD)).map(([name]) => name.split(" ")[0]);
  for (const name of ["todo_list", "calendar_list", "link_list", "note_search", "note_read", "note_list", "goal_list", "goal_read", "goal_hands", "automation_list", "area_list"]) assert.ok(told.includes(name), `${name} tells a service on the list`);
  const everything = [...found.values()].join("\n");
  for (const words of [
    `Call ${WORD}`, `Water the plants for ${WORD}`, `${WORD} at work`, `${WORD}'s page`, `On ${WORD}`, `For ${WORD}`, `${WORD} pinned`, `Lunch with ${WORD}`, `${WORD} likes soup`, `Ask ${WORD} for the soup`,
    `${WORD} watch`, `Look for news of ${WORD}`, `${WORD} matters`, `A garden ready for ${WORD}`, `Lay a table for ${WORD}`, `words on ${WORD}`, `Errands for ${WORD}`, `Lunch: ${WORD}`,
  ]) assert.ok(everything.includes(words), `“${words}” was written, and is told`);
  assert.ok(isGuarded(world, listed.conversation));
  const again = await turn(OTHER, async () => {}, { conversationId: listed.conversation });
  assert.equal(again.run.state, "failed");
  assert.match(JSON.stringify(again.run.outcome), /unlisted_service/);

  // Once the user has said that they keep what was written, it is theirs, and any model they choose reads it.
  await all.home.forgetter.forget(ME, { pages: true, decided: true, keep: all.home.forgetter.kept(ME).wrote.map(({ ref }) => ref) }).finish();
  const kept = await look(OTHER);
  assert.ok(leaks().length > 20, `${leaks().length} ways`);
  assert.ok(!isGuarded(world, kept.conversation));
});

test("nor is it in what a background job is asked, or can read, on such a service", async (t) => {
  const all = open(t), { world, op, jobs } = all;
  const made = await writeAll(all);
  op("link.autofile", { enabled: true });
  setCompile(world, { enabled: true });
  saveClip(world, { url: "https://garden.example/seeds", title: "Seeds" });
  op("goal.tidy", { id: made.goal });
  let later = Date.now() + 9 * 86_400_000;
  const read = new Map<string, string>();
  const look = (service: AiService) => jobs(service, later, async (call, request) => {
    for (const tool of request.tools) {
      const params = { goal_page: { page: `page:${made.folder}/Seeds` }, note_read: { page: "Recipes" }, note_search: { query: "soup" }, link_file: { id: "none", category: "x" }, link_area: { category: "x" } }[tool.name] ?? {};
      if (/_(list|work|page|read|search|file|area)$/.test(tool.name)) read.set(tool.name, await call(tool.name, params));
    }
  });
  const elsewhere = await look(OTHER);
  assert.deepEqual(elsewhere.started.sort(), ["goal-tidy", "link-file", "note-compile"]);
  for (const { goal, instructions, recap } of elsewhere.requests) assert.doesNotMatch(`${goal}\n${instructions}\n${recap}`, new RegExp(WORD));
  for (const [name, said] of read) assert.doesNotMatch(said, new RegExp(WORD), name);
  assert.match(elsewhere.requests.find((one) => /^Tidy the goal “Garden”/.test(one.goal))!.goal, /of the goal's things not named here.*goal_work says/);
  for (const run of elsewhere.runs) assert.ok(!isGuarded(world, run.conversationId), run.profile);

  op("goal.tidy", { id: made.goal });
  later += 60_000;
  const listed = await look(LISTED);
  const tidied = listed.runs.find((run) => run.profile === "goal-tidy")!;
  assert.match(read.get("goal_work")!, new RegExp(`A garden ready for ${WORD}`));
  assert.ok(isGuarded(world, tidied.conversationId));
});

test("the words are kept from it wherever the user takes them, and what the user wrote stays in reach", async (t) => {
  const all = open(t), { world, notes, op, turn, accept } = all;
  for (const title of ["Recipes", "Journal", "Errands", "Shelf"]) notes.create(world, { parent: null, title, text: `The user's own words on ${title}.\n` });
  const told = await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    await call("note_add", { title: "Lunch", text: `${WORD} likes soup.` });
    assert.match(await call("note_remember", { fact: `The user has lunch with ${WORD}`, quote: `I have lunch with ${WORD}` }), /^Noted/);
    await call("link_save", { url: "https://people.example/q", title: `${WORD} at work` });
    await call("automation_add", { name: "Watch", goal: `Look for news of ${WORD}`, at: "08:00" });
    await call("propose", { title: "A new name", summary: "x", calls: [{ tool: "note_move", params: { page: "Errands", title: `Errands for ${WORD}` } }] });
  }, { goal: `I have lunch with ${WORD} every week, and like to be reminded of it` });
  accept(told.conversation);
  await turn(OTHER, async (call) => { assert.match(await call("note_remember", { fact: "The user grows soup herbs", quote: "I grow soup herbs on the balcony" }), /^Noted/); }, { goal: "I grow soup herbs on the balcony, remember that" });
  // The user renames a page of theirs, moves one below it, puts an answer on another, and a link on a goal.
  op("note.move", { id: "Lunch", title: "Dinner" });
  op("note.move", { id: "Shelf", parent: `Errands for ${WORD}` });
  op("note.put", { id: "Recipes", text: `Soup for ${WORD}`, from: { conversation: told.conversation, run: told.run.id } });
  const goal = (op("goal.create", { name: "Garden", sentence: "Grow soup" }) as { id: string }).id;
  const link = clipsWithPaths(world).find((one) => one.url.startsWith("https://people.example/q"))!;
  op("goal.list_add", { id: goal, list: "kept", items: [{ kind: "web", url: link.url, name: link.title }] });

  const found = new Map<string, string>();
  const look = (service: AiService) => turn(service, async (call) => {
    found.clear();
    for (const [name, params] of [
      ["note_list", {}], ["note_search", { query: "soup" }], ["note_search", { query: "lunch" }], ["note_read", { page: "Dinner" }], ["note_read", { page: "Shelf" }], ["note_read", { page: "Recipes" }], ["note_read", { page: "Journal" }],
      ["note_read", { page: `Errands for ${WORD}/Shelf` }], ["note_read", { page: "zirma_notes/About you" }], ["goal_read", { goal }], ["link_list", {}], ["automation_list", {}],
    ] as const) found.set(`${name} ${JSON.stringify(params)}`, await call(name, params));
  });
  const elsewhere = await look(OTHER);
  assert.equal(elsewhere.run.state, "completed", JSON.stringify(elsewhere.run.outcome));
  // What the model itself asked with is no leak: it had the word from somewhere else.
  for (const [asked, said] of found) assert.ok(asked.includes(WORD) || !said.includes(WORD), `${asked}: ${said}`);
  assert.match(found.get(`note_read ${JSON.stringify({ page: `Errands for ${WORD}/Shelf` })}`)!, /not (found|there|shown)|No page/i);
  assert.match(found.get(`note_read {"page":"Journal"}`)!, /The user's own words on Journal/);
  assert.match(found.get(`goal_read ${JSON.stringify({ goal })}`)!, /Garden.*Grow soup/, "a link put on a goal hides the link, not the goal");
  // The page about the user is told line by line: here, and in the instructions of every conversation.
  assert.match(found.get(`note_read {"page":"zirma_notes/About you"}`)!, /grows soup herbs/);
  assert.match(elsewhere.request.instructions, /grows soup herbs/);
  assert.doesNotMatch(elsewhere.request.instructions, new RegExp(WORD));
  assert.ok(!isGuarded(world, elsewhere.conversation));

  const listed = await look(LISTED);
  assert.ok([...found.values()].filter((said) => said.includes(WORD)).length >= 8);
  assert.ok(isGuarded(world, listed.conversation));

  // Asked on such a page, a service off the list is not asked at all, and the conversation may go on with another.
  const onPage = { context: { view: "note.home", title: "Notes", summary: "Dinner", open: { id: "Dinner" }, things: "note" } };
  const refused = await turn(OTHER, async () => assert.fail("asked"), onPage);
  assert.deepEqual([refused.run.state, (refused.run.outcome as { error?: string }).error], ["failed", "unlisted_service"]);
  assert.ok(!isGuarded(world, refused.conversation));
  const asked = await turn(LISTED, async () => {}, onPage);
  assert.ok(asked.run.state === "completed" && isGuarded(world, asked.conversation));
  // A page of the user's own, open in the same way, is asked about anywhere.
  const own = await turn(OTHER, async () => {}, { context: { ...onPage.context, summary: "Journal", open: { id: "Journal" } } });
  assert.ok(own.run.state === "completed" && !isGuarded(world, own.conversation));
});

test("nor is it told which account: no tool, and no instructions, say the address to it", async (t) => {
  const asked: string[] = [];
  const services: ServicesNow = (listed) => ({
    google: { accounts: () => [{ email: ME, capabilities: ["calRead", "calWrite", "mailRead", "mailSend"] }], // The pages' own sign-in, with one calendar that goes by the address, as Google's first one does.
      session: async () => ({ get: async (url: string) => ({ items: url.includes("calendarList") ? [{ id: ME, summary: ME, primary: true, accessRole: "owner" }] : [] }) }) as unknown as GoogleSession },
    googleAi: {
      accounts: () => [{ email: ME, capabilities: ["calRead", "calWrite", "mailRead", "mailSend"], broken: false, ...(listed === false ? { unlisted: true } : {}) }],
      async open(email) { asked.push(email); throw new ServiceError("unavailable", `No way to ${email} here`); },
    },
  });
  const { home, world, turn } = open(t, services);
  await home.syncModule("calendar");
  const said = new Map<string, string>();
  const week = { from: "2027-02-01", to: "2027-02-07" }, event = `${ME}:e1`;
  const look = (service: AiService, context?: Record<string, unknown>) => turn(service, async (call) => {
    said.clear();
    const tell = async (name: string, params: Record<string, unknown> = {}) => { said.set(`${name} ${JSON.stringify(params)}`, await call(name, params)); };
    await tell("calendar_list", week);
    await tell("calendar_list", { event: "selected" });
    await tell("calendar_list", { event: event.replace(ME, "google-account-1") });
    await tell("mail_list");
    await tell("mail_list", { mailbox: "google-account-1" });
    await tell("mail_read", { id: "m1", mailbox: "google-account-1" });
    for (const [tool, params] of [
      ["calendar_add", { title: "Write", start: "2027-02-05T14:00", end: "2027-02-05T15:00" }],
      ["calendar_add", { title: "Read", start: "2027-02-06T14:00", end: "2027-02-06T15:00", calendar: "google-account-1" }],
      ["calendar_remove", { event: "selected" }], ["mail_send", { to: ["ann@example.org"], subject: "Hello", body: "Hi", from: "google-account-1" }],
    ] as const) await tell("propose", { title: "A change", summary: "x", calls: [{ tool, params }] });
  }, context ? { context } : {});
  const page = { view: "calendar.week", title: "Calendar", summary: `2 events in ${ME}`, selection: { id: `calendar:${event}`, title: `Lunch with ${ME}` }, things: "calendar" };
  const elsewhere = await look(OTHER, page);
  assert.equal(elsewhere.run.state, "completed", JSON.stringify(elsewhere.run.outcome));
  for (const [name, words] of said) assert.doesNotMatch(words, /me@example|me%40example/i, `${name}: ${words}`);
  assert.doesNotMatch(`${elsewhere.request.opening}\n${elsewhere.request.instructions}\n${elsewhere.request.goal}`, /me@example|Lunch with/i);
  assert.match(said.get(`calendar_list ${JSON.stringify(week)}`)!, /^Not read: the user's Google calendar/);
  assert.deepEqual(asked, [], "and nothing was asked of Google for it");
  // The account the model named by its alias is the one meant, and the user is shown which.
  assert.ok(listOpenProposals(world).some((one) => JSON.stringify(one.steps).includes(ME)), [...said].map((one) => one.join(" → ")).join("\n"));

  const listed = await look(LISTED, page);
  assert.equal(listed.run.state, "completed", JSON.stringify(listed.run.outcome));
  assert.ok(asked.length > 0 && asked.every((one) => one === ME));
  assert.ok([...said.values()].some((words) => words.includes(ME)), [...said].map((one) => one.join(" → ")).join("\n"));
});

test("a message that has the words in itself keeps them, asked of a service that may not read them or not", async (t) => {
  const { home, world, turn } = open(t);
  await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    await call("todo_add", { title: `Call ${WORD}` });
    await call("automation_add", { name: "Watch", goal: `Look for news of ${WORD}`, at: "08:00" });
  });
  const todo = listTodos(world)[0], page = { view: "todo.list", title: "Todos" };
  const refused = await turn(OTHER, async () => assert.fail("asked"), { goal: `About the todo “${todo.title}”: move it after lunch`, context: { ...page, selection: { id: `todo:${todo.id}`, title: todo.title } } });
  const fired = getRun(world, runAutomationNow(world, listAutomations(world).find((one) => one.name === "Watch")!.id, "by-hand", { profile: ASSISTANT_PROFILE }).id).run;
  home.kick();
  await home.idle();
  // Each conversation still has the message: gone on with, it is told again, and another finds it by its words.
  for (const conversationId of [refused.conversation, fired.conversationId]) {
    assert.ok(isGuarded(world, conversationId));
    const then = await turn(OTHER, async () => assert.fail("asked"), { goal: "well?", conversationId, context: page });
    assert.equal((then.run.outcome as { error?: string }).error, "unlisted_service");
  }
  for (const query of ["lunch", "news"]) await turn(OTHER, async (call) => { assert.doesNotMatch(await call("chat_search", { query }), new RegExp(WORD)); }, { goal: "look back" });
});

test("a todo made from a page is told of as the page is, and a message about it goes where the page may", async (t) => {
  const { world, notes, turn } = open(t);
  await turn(LISTED, async (call) => { noteAccountRead(world, ME, true); await call("note_add", { title: "Plan", text: `- [ ] Call ${WORD} about soup` }); });
  const { library, id } = notes.library(world), blocks = parsePage(library.read("Plan")!.text).blocks.map((one) => one.block);
  const ref = taskRef(id, "Plan", blocks, blocks.findIndex((block) => block.kind === "item"))!;
  const { todo } = addFromNote(world, { title: `Call ${WORD} about soup`, source: { kind: "note", ref, label: "Plan" } });
  const asked = await turn(OTHER, async () => assert.fail("asked"), { goal: "split it", context: { view: "todo.list", title: "Todos", selection: { id: `todo:${todo.id}`, title: todo.title } } });
  assert.equal((asked.run.outcome as { error?: string }).error, "unlisted_service");
});

test("a name Zirma gave is kept where others say it: in the links to the page, in the lines about the user, and on the goal it is of", async (t) => {
  const { world, notes, op, turn, accept } = open(t);
  const page = (parent: string | null, title: string, text: string) => notes.create(world, { parent, title, text });
  page(null, "Errands", "my errands\n");
  page("Errands", "Shelf", "A shelf of oak.\n");
  page(null, "Oven", "an oven\n");
  page("Oven", "Shelf", "another shelf\n");
  page(null, "Journal", "See [[Errands/Shelf]] today.\n");
  page(null, "Diary", "See [[Oven/Shelf]] often.\n");
  page(null, "Recipes", "pasta\n");
  const goal = (op("goal.create", { name: "Garden" }) as { id: string }).id;
  const words = `I cook from [[Recipes]] when I have lunch with ${WORD}`;
  const told = await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    assert.match(await call("note_remember", { fact: `The user cooks from [[Recipes]] when they have lunch with ${WORD}`, quote: words }), /^Noted/);
    await call("propose", { title: "New names", summary: "x", calls: [
      { tool: "note_move", params: { page: "Errands", title: `Errands for ${WORD}` } },
      { tool: "note_move", params: { page: listGoals(world)[0].folder, title: `Garden for ${WORD}` } },
    ] });
  }, { goal: words });
  accept(told.conversation);
  op("goal.list_add", { id: goal, list: "kept", items: [{ kind: "page", page: "Recipes" }] });
  // The user puts a page of theirs under it, and gives the one the line links to another name.
  op("note.move", { id: "Oven/Shelf", parent: `Errands for ${WORD}`, title: "Shelf two" });
  op("note.move", { id: "Recipes", title: "Cooking" });
  const { name } = listGoals(world)[0];
  assert.match(name, new RegExp(WORD));

  const look = async (context?: Record<string, unknown>) => {
    const said: string[] = [];
    const { run, request } = await turn(OTHER, async (call) => {
      for (const one of ["Journal", "Diary", "Cooking"]) said.push(await call("note_read", { page: one }));
      for (const query of ["today", "often"]) said.push(await call("note_search", { query }));
      said.push(await call("note_list"), await call("goal_list"));
    }, context ? { context } : {});
    return { run, said: [...said, ...(run.state === "completed" ? [request.instructions, request.opening ?? ""] : [])] };
  };
  const plain = await look();
  assert.equal(plain.run.state, "completed");
  for (const said of plain.said) assert.doesNotMatch(said, new RegExp(WORD));
  assert.match(plain.said[2], /pasta/, "a page with no such name in it is read as ever");
  // Asked from the goal, by a page of the user's that stands on it: its name goes along with the message.
  const there = await look({ view: "goal.home", title: "Goals", summary: name, open: { id: "Cooking", title: "Cooking", containerId: goal }, things: "note" });
  assert.equal((there.run.outcome as { error?: string }).error, "unlisted_service");
});

test("what a page or a link says is known after it changed its name or address elsewhere, and is gone with the thing", async (t) => {
  const { world, notes, op, turn } = open(t);
  const goal = (op("goal.create", { name: "Garden" }) as { id: string }).id;
  await turn(LISTED, async (call) => {
    noteAccountRead(world, ME, true);
    await call("note_add", { title: "Lunch", text: `${WORD} likes soup.` });
    await call("link_save", { url: "https://bit.ly/zirma-trial", title: `${WORD} at work` });
  });
  // Another app gives the page a new name and a line more, between two looks at the folder; the short address leads on.
  const { library } = notes.library(world), before = library.read("Lunch")!.text;
  unlinkSync(library.file("Lunch"));
  writeFileSync(library.file("Lunch in March"), `${before}\nA line of mine.\n`);
  indexLibrary(world, library);
  const [link] = clipsWithPaths(world);
  recordPage(world, link.id, { url: "https://people.example/q", title: "x" });
  const item = { kind: "web", url: "https://people.example/q" };
  op("goal.list_add", { id: goal, list: "kept", items: [{ ...item, name: link.title }] });
  const said: string[] = [];
  await turn(OTHER, async (call) => { said.push(await call("note_search", { query: "soup" }), await call("note_read", { page: "Lunch in March" }), await call("link_list"), await call("goal_read", { goal })); });
  for (const one of said) assert.doesNotMatch(one, new RegExp(WORD));
  const brought = await turn(OTHER, async () => assert.fail("asked"), { goal: "what of this?", context: { view: "core.chat", links: [{ url: item.url, title: link.title }] } });
  assert.equal((brought.run.outcome as { error?: string }).error, "unlisted_service");

  // Taken off the goal and out of the links, and the user keeps the same address again in their own words.
  op("goal.list_take", { id: goal, list: "kept", items: [item] });
  op("link.remove", { id: link.id });
  saveClip(world, { url: item.url, title: "My own reading" });
  op("goal.list_add", { id: goal, list: "kept", items: [{ ...item, name: "My own reading" }] });
  await turn(OTHER, async (call) => {
    assert.match(await call("link_list"), /My own reading/);
    assert.match(await call("goal_read", { goal }), /My own reading/);
  });
});

test("what a model may not be told of it does not write over", async (t) => {
  const { world, notes, op, turn, jobs, accept } = open(t);
  const goal = (op("goal.create", { name: "Garden" }) as { id: string }).id, { library } = notes.library(world);
  const main = { goal: "draft the big picture", context: { view: "goal.home", open: { id: listGoals(world)[0].overview!, containerId: goal }, things: "note" } };
  const drafted = await turn(OTHER, async (call) => { await call("goal_draft", { page: "picture", text: "My own long words on beds and soil." }); }, main);
  accept(drafted.conversation);
  const picture = `${listGoals(world)[0].folder}/Big picture`;
  await turn(LISTED, async (call) => { noteAccountRead(world, ME, true); await call("note_put", { page: picture, text: `A table for ${WORD}.` }); });
  const text = library.read(picture)!.text;
  await turn(OTHER, async (call) => { assert.match(await call("goal_draft", { page: "picture", text: "A short new picture." }), /^Not drafted: .*not shown to you/); }, { ...main, conversationId: drafted.conversation });
  assert.deepEqual([library.read(picture)!.text, listOpenProposals(world)], [text, []]);

  // The note of a goal that the user has written in since, the same; Zirma's own, left as it was, is written anew.
  op("goal.todo_add", { id: goal, title: "Dig the beds" });
  let later = Date.now();
  const tidy = async (service: AiService, line: string) => {
    op("goal.tidy", { id: goal });
    later += 60_000;
    let answer = "";
    await jobs(service, later, async (call, request) => {
      if (!request.tools.some((tool) => tool.name === "goal_note")) return;
      if (service === LISTED) noteAccountRead(world, ME, true);
      assert.ok(service === LISTED || !request.goal.includes(WORD));
      answer = await call("goal_note", { next: { text: line, sources: [/todo:[\w-]+/.exec(request.goal)![0]] } });
    });
    return answer;
  };
  const note = `${listGoals(world)[0].folder}/Now`;
  assert.match(await tidy(LISTED, `Dig the beds before ${WORD} comes`), /^Written/);
  assert.match(await tidy(OTHER, "Dig the beds"), /^Written/);
  assert.match(await tidy(LISTED, `Dig the beds before ${WORD} comes`), /^Written/);
  const read = library.read(note)!;
  notes.save(world, { id: note, base: read.fp, text: `${read.text}\nRent the tiller first.\n` });
  assert.match(await tidy(OTHER, "Dig the beds"), /^Not written: the user has changed your last note/);
  assert.match(library.read(note)!.text, /Rent the tiller first/);
});
