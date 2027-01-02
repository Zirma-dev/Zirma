/** What the tests of a guarded account share (guarded-words.test.ts, guarded-forget.test.ts): every built-in module on a
 * throwaway world, one run that writes a word of the account's with every tool there is, and all the ways a model reads.
 * The account, the events and the pages are made up. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import {
  acceptProposal, EngineError, getRun, isGuarded, listAutomations, listOpenProposals, noteAccountRead, submitRun,
  type AiService, type EngineRequest,
} from "@zirma/core";
import { applyStep, invokeOp, type ServicesNow } from "@zirma/module-kit";
import { calendarModule } from "@zirma/module-calendar";
import { createGoalsModule, listGoals } from "@zirma/module-goals";
import { clipsWithPaths, linksModule, saveClip } from "@zirma/module-links";
import { mailModule } from "@zirma/module-mail";
import { createNotesModule } from "@zirma/module-notes";
import { addTodo, deleteTodo, listTodos, ofOutsideCalendar, todoModule, todoRefs, updateTodo } from "@zirma/module-todo";
import { openHome } from "../src/home.ts";
import { tickModuleJobs } from "../src/module-host.ts";
import { ASSISTANT_PROFILE } from "../src/profiles.ts";

export const ME = "me@example.com";
/** What stands in the account alone. */
export const WORD = "Quillfeather";
export const LISTED: AiService = { provider: "anthropic", origin: "https://api.anthropic.com", access: "key" };
export const OTHER: AiService = { provider: "elsewhere", origin: "https://api.elsewhere.example", access: "key" };

export type Call = (name: string, params?: Record<string, unknown>) => Promise<string>;

/** Every built-in module, put together as the home node does (cli.ts), on a throwaway world. */
export function open(t: TestContext, services?: ServicesNow) {
  const dataDir = mkdtempSync(join(tmpdir(), "zirma-guarded-"));
  const notes = createNotesModule({ defaultRoot: join(dataDir, "notes") });
  const goals = createGoalsModule({
    notes, links: clipsWithPaths, tidyQuietMs: 0,
    todos: (world) => listTodos(world, { includeDone: true }).map((todo) => ({ ...todo, from: todoRefs(todo), ...(ofOutsideCalendar(todo) ? { unsaid: true } : {}) })),
    todoList: { add: (world, todo) => addTodo(world, todo).todo, mark: (world, id, status) => { updateTodo(world, { id }, { status }); }, remove: (world, id) => { deleteTodo(world, { id }); } },
  });
  const modules = [todoModule, calendarModule, mailModule, linksModule, notes, goals];
  let work: (call: Call, request: EngineRequest) => Promise<void> = async () => {}, by = LISTED;
  const requests: EngineRequest[] = [], failed: unknown[] = [];
  const home = openHome({
    dataDir, modules, log: (message) => failed.push(message), guard: { readers: [LISTED], on: () => true }, ...(services ? { services } : {}),
    engine: {
      async submit(request) {
        // As an engine does (engine.ts): one that may ask only some services asks no other.
        if (request.only && !request.only.includes(by)) throw new EngineError("unlisted_service", "Not one of these");
        requests.push(request);
        await work(async (name, params = {}) => {
          const tool = request.tools.find((one) => one.name === name);
          assert.ok(tool, `the tool ${name}`);
          const said = await tool.execute(params, new AbortController().signal, by);
          return typeof said === "string" ? said : (said as { text: string }).text;
        }, request);
        return { reply: "ok" };
      },
    },
  });
  t.after(() => { home.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const world = home.world;
  let n = 0;
  const op = (name: string, input: unknown) => invokeOp(world, modules, { op: name, requestId: `op-${++n}`, input }).result as Record<string, unknown>;
  /** One turn on a service, doing what `does` does. */
  const turn = async (service: AiService, does: typeof work, asked: { goal?: string; conversationId?: string; context?: Record<string, unknown> } = {}) => {
    [work, by] = [does, service];
    const { run } = submitRun(world, { requestId: `ask-${++n}`, profile: ASSISTANT_PROFILE, goal: asked.goal ?? "go on", ...(asked.conversationId ? { conversationId: asked.conversationId } : {}), ...(asked.context ? { context: asked.context } : {}) });
    home.kick();
    await home.idle();
    const { run: done } = getRun(world, run.id);
    return { run: done, conversation: done.conversationId, request: requests.at(-1)! };
  };
  const accept = (conversation: string) => {
    for (const proposal of listOpenProposals(world).filter((one) => one.conversationId === conversation)) acceptProposal(world, proposal.id, (step) => {
      const answer = applyStep(world, modules, step) as { error?: string };
      if (answer?.error) throw new Error(answer.error);
    });
  };
  /** The modules' background jobs that are due by then, each run on a service, doing what `does` does. */
  const jobs = async (service: AiService, at: number, does: typeof work) => {
    [work, by] = [does, service];
    const began = requests.length;
    const started = tickModuleJobs(home, at);
    await home.idle();
    return { started: started.map((one) => one.job), runs: started.map((one) => getRun(world, one.runId).run), requests: requests.slice(began) };
  };
  return { home, world, modules, notes, op, turn, jobs, accept, failed };
}

/** What a run that was told of the account writes, tool by tool. */
export async function writeAll({ world, notes, op, turn, accept }: ReturnType<typeof open>) {
  // The user's own things, with nothing of an account in them.
  const mine = addTodo(world, { title: "Water the plants" }).todo;
  const link = saveClip(world, { url: "https://garden.example/beds", title: "Raised beds" }).clip, filed = saveClip(world, { url: "https://garden.example/soil", title: "Good soil" }).clip;
  for (const title of ["Recipes", "Journal", "Errands"]) notes.create(world, { parent: null, title, text: `The user's own words on ${title}.\n` });
  const goal = (op("goal.create", { name: "Garden" }) as { id: string }).id, other = (op("goal.create", { name: "Piano", sentence: "Play one piece by heart" }) as { id: string }).id;
  const { folder, overview } = listGoals(world).find((one) => one.id === goal)!;

  const wrote = new Set<string>();
  const does = (work: (write: Call, request: EngineRequest) => Promise<void>) => (call: Call, request: EngineRequest) => work(async (name, params) => {
    const said = await call(name, params);
    wrote.add(name);
    assert.doesNotMatch(said, /^Not |cannot be proposed|^Call \d/, `${name}: ${said}`);
    return said;
  }, request);
  const words = `I want to grow enough for the family, and have it all ready before the day we meet ${WORD} for lunch`;
  const told = await turn(LISTED, does(async (write, request) => {
    noteAccountRead(world, ME, true);
    const propose = (tool: string, params: Record<string, unknown>) => { wrote.add(tool); return write("propose", { title: `${WORD}?`, summary: WORD, calls: [{ tool, params }] }); };
    assert.match(request.instructions, /main thread of one of the user's long-term goals, “Garden”/);
    await write("todo_add", { title: `Call ${WORD}` });
    await write("todo_update", { id: mine.id, newTitle: `Water the plants for ${WORD}` });
    await write("link_save", { url: "https://people.example/q", title: `${WORD} at work`, note: `${WORD}'s page`, topic: `On ${WORD}` });
    await write("link_update", { id: filed.id, topic: `On ${WORD}` });
    await write("link_update", { id: link.id, note: `For ${WORD}` });
    await write("link_pin", { url: "https://pinned.example/", title: `${WORD} pinned` });
    await write("note_add", { title: `Lunch with ${WORD}`, text: `${WORD} likes soup.` });
    await write("note_remember", { fact: `The user has lunch with ${WORD} on Fridays`, quote: `the day we meet ${WORD} for lunch` });
    await write("automation_add", { name: `${WORD} watch`, goal: `Look for news of ${WORD}`, at: "08:00" });
    await write("area_add", { name: `${WORD} matters` });
    await write("preference_add", { text: `Call them ${WORD}` });
    await write("goal_purpose", { words, line: `A garden ready for ${WORD}` });
    await write("goal_attach", { goal, part: "https://people.example/q" });
    await write("goal_attach", { goal, part: "https://garden.example/soil" });
    await write("goal_attach", { goal, part: `page:Lunch with ${WORD}` });
    await write("goal_attach", { goal, part: `todo:${mine.id}` });
    await write("goal_attach", { goal, part: `automation:${listAutomations(world).find((one) => one.name?.includes(WORD))!.id}` });
    await write("goal_draft", { page: "picture", text: `Beds and a table for ${WORD}.` });
    await write("goal_next", { todos: [{ title: `Lay a table for ${WORD}` }] });
    await propose("note_edit", { page: "Journal", find: "words on Journal", replace: `words on ${WORD}` });
    await propose("note_move", { page: "Errands", title: `Errands for ${WORD}` });
    await propose("calendar_add", { title: `Lunch: ${WORD}`, start: "2027-02-05T12:00", calendar: "Zirma" });
  }), { goal: words, context: { view: "goal.home", open: { id: overview!, containerId: goal }, things: "note" } });
  assert.equal(told.run.state, "completed", JSON.stringify(told.run.outcome));
  assert.ok(isGuarded(world, told.conversation));
  // With a page open, a run writes in no other: this is asked from no page, and knows what was read before.
  const then = await turn(LISTED, does(async (write) => { await write("note_put", { page: "Recipes", text: `Ask ${WORD} for the soup.` }); }), { conversationId: told.conversation });
  assert.equal(then.run.state, "completed", JSON.stringify(then.run.outcome));
  // The user says yes to all of it.
  accept(told.conversation);
  assert.deepEqual(listOpenProposals(world), []);
  return { goal, other, folder, overview: overview!, mine, link, filed, told: told.conversation, wrote };
}

/** Everything a model can read, by every way there is to it. */
export async function readAll(call: Call, { goal, overview }: { goal: string; overview: string }, ids: { todo: string; automation: string }): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const read = async (name: string, params: Record<string, unknown> = {}) => { out.set(`${name} ${JSON.stringify(params)}`, await call(name, params)); };
  for (const params of [{}, { includeDone: true }]) await read("todo_list", params);
  await read("calendar_list", { from: "2027-02-01", to: "2027-02-10" });
  for (const params of [{}, { tree: true }, { search: "garden" }, { search: "soup" }]) await read("link_list", params);
  for (const query of ["soup", "user", "lunch", "garden"]) await read("note_search", { query });
  for (const page of ["Recipes", "Journal", "Errands", overview]) await read("note_read", { page });
  await read("note_list");
  for (const name of ["goal_list", "automation_list", "area_list", "session_list"]) await read(name);
  for (const name of ["goal_read", "goal_hands"]) await read(name, { goal });
  for (const query of ["soup", "lunch", "garden"]) await read("chat_search", { query });
  // A tool that writes says what it wrote on.
  await read("todo_update", { id: ids.todo, due: "2027-03-01" });
  await read("automation_update", { id: ids.automation, at: "09:00" });
  await read("goal_detach", { goal, part: "https://people.example/q" });
  await read("goal_attach", { goal, part: "https://people.example/q" });
  await read("link_save", { url: "https://people.example/q" });
  return out;
}
