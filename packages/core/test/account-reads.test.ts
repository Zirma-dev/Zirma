/** Whom a conversation's words may go to once it was told something of a connected account (src/account-reads.ts). */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  chatsThatRead, CORE_MIGRATIONS, createAutomation, createRunDrain, getRun, isGuarded, noteAccountRead, openWorld, readBy, runAutomationNow, submitRun,
  type AiService, type EngineRequest, type RunTool, type World,
} from "../src/index.ts";

const LISTED: AiService = { provider: "anthropic", origin: "https://api.anthropic.com", access: "key" };
const PASSES_ON: AiService = { provider: "openrouter", origin: "https://openrouter.ai", access: "key", denies: true };

function open(t: TestContext): World {
  const w = openWorld(":memory:", CORE_MIGRATIONS);
  t.after(() => w.close());
  return w;
}

test("a service is on the list by the address asked and the way in, not by its name; one that passes words on only when it was asked not to", () => {
  const readers = [LISTED, PASSES_ON];
  assert.ok(readBy(readers, { ...LISTED }));
  assert.ok(readBy(readers, { ...PASSES_ON }));
  assert.ok(!readBy(readers, undefined));
  assert.ok(!readBy(readers, { ...LISTED, origin: "https://proxy.example" }));
  assert.ok(!readBy(readers, { ...LISTED, access: "subscription" }));
  assert.ok(!readBy(readers, { provider: "openrouter", origin: "https://openrouter.ai", access: "key" }));
});

test("once a run was told something of an account its conversation stays with the services on the list, and no other conversation does", async (t) => {
  const w = open(t), requests: EngineRequest[] = [], said: string[] = [];
  const read: RunTool = {
    name: "calendar_list", label: "Calendar", description: "", parameters: { type: "object" },
    execute: (_params, _signal, context) => { if (!context?.listed) return "Not read."; noteAccountRead(w, "me@example.com", true); return "Dentist at ten."; },
  };
  let by: AiService | undefined = LISTED, on = false;
  const drain = createRunDrain(w, {
    async submit(request) { requests.push(request); if (/calendar/.test(request.goal)) said.push(await request.tools[0].execute({}, new AbortController().signal, by)); return { reply: "ok" }; },
  }, { owner: "test", profiles: { assistant: { instructions: "", tools: [read] }, automation: { instructions: "", tools: [read], unattended: true } }, guard: { readers: [LISTED], on: () => on } });
  let count = 0;
  const ask = async (goal: string, conversationId?: string) => {
    const { run } = submitRun(w, { requestId: `r${++count}`, goal, profile: "assistant", ...(conversationId ? { conversationId } : {}) });
    await drain.kick();
    return getRun(w, run.id).run.conversationId;
  };
  const kept = () => { const { only, discreet } = requests.at(-1)!; return { only, discreet }; };

  by = undefined;
  const unlisted = await ask("my calendar");
  assert.deepEqual([said.pop(), isGuarded(w, unlisted)], ["Not read.", false], "an engine that does not say whom it asks is told nothing");
  by = LISTED;
  const chat = await ask("my calendar");
  assert.deepEqual([said.pop(), isGuarded(w, chat), chatsThatRead(w, "me@example.com")], ["Dentist at ten.", true, [{ id: chat, cleared: false }]]);
  assert.deepEqual(kept(), { only: undefined, discreet: undefined }, "nothing to keep when it began");
  await ask("and then?", chat);
  assert.deepEqual(kept(), { only: [LISTED], discreet: true });
  await ask("something else");
  assert.deepEqual(kept(), { only: undefined, discreet: undefined });
  on = true;
  await ask("something else");
  assert.deepEqual(kept(), { only: undefined, discreet: true }, "where a run could read an account, the service is asked for discretion from the start");
  on = false;

  // A rule's next firing starts from nothing, so it may run on any model; one that is given the last result may not.
  for (const continueLast of [false, true]) {
    const rule = createAutomation(w, { name: "Brief", goal: "my calendar", schedule: { at: "08:00", days: [1, 2, 3, 4, 5, 6, 7] }, enabled: true, continueLast });
    runAutomationNow(w, rule.id, `first-${continueLast}`, { profile: "automation" });
    await drain.kick();
    const again = runAutomationNow(w, rule.id, `again-${continueLast}`, { profile: "automation" });
    await drain.kick();
    assert.ok(isGuarded(w, again.conversationId));
    assert.deepEqual(kept().only, continueLast ? [LISTED] : undefined);
  }
});
