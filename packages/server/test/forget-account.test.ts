/** Clearing what is kept of an account Zirma may no longer read (src/forget-account.ts), with something still at work. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { accountsRead, getRun, noteAccountRead, submitRun, type EnginePort } from "@zirma/core";
import { defineModule, type ZirmaModule } from "@zirma/module-kit";
import { openHome } from "../src/index.ts";

const ME = "me@example.com";
function setup(t: TestContext, modules: ZirmaModule[], engine: Partial<EnginePort> = {}) {
  const logged: string[] = [];
  const home = openHome({
    dataDir: mkdtempSync(join(tmpdir(), "zirma-forget-")), modules, log: (message) => logged.push(message),
    engine: { async submit() { noteAccountRead(home.world, ME, true); return { reply: "SECRET" }; }, ...engine },
  });
  t.after(() => home.close());
  const ask = (requestId: string) => { const { run } = submitRun(home.world, { requestId, goal: "x", profile: "assistant" }); home.kick(); return run.id; };
  return { home, logged, ask, outcome: (id: string) => getRun(home.world, id).run.outcome };
}

test("a run still telling of it is stopped, and what it says meanwhile goes too; the engine's copy is asked for once it has", async (t) => {
  const order: string[] = [];
  let reading = () => {}, answer = () => {};
  const read = new Promise<void>((resolve) => { reading = resolve; }), go = new Promise<void>((resolve) => { answer = resolve; });
  const { home, ask, outcome } = setup(t, [], {
    async submit() { noteAccountRead(home.world, ME, true); reading(); await go; order.push("answered"); return { reply: "SECRET" }; },
    async forget() { order.push("forgot"); },
  });
  const run = ask("r1");
  await read;
  const { stayed, finish } = home.forgetter.forget(ME, { pages: true, decided: true });
  assert.deepEqual([stayed, getRun(home.world, run).run.state], [[], "cancelling"]);
  const finished = finish();
  answer();
  await finished;
  assert.deepEqual([order, getRun(home.world, run).run.state, accountsRead(home.world)], [["answered", "forgot"], "completed", []]);
  assert.doesNotMatch(JSON.stringify(outcome(run)), /SECRET/);
});

test("what could not be taken is said to have stayed, a module that cannot answer holds nothing up, and the rest waits for the next start when the engine fails", async (t) => {
  const there = new Set(["a:1", "a:2", "a:3"]), cleared: string[] = [];
  let fails = true;
  const { home, logged, ask, outcome } = setup(t, [
    defineModule({
      id: "a", title: "A", migrations: [], ops: [], tools: [],
      forget: {
        account: (_world, account) => { cleared.push(account); },
        wrote: () => [...there].map((ref) => ({ ref, title: ref })),
        take: (_world, _work, refs) => { for (const ref of refs) if (ref !== "a:2") there.delete(ref); },
      },
    }),
    defineModule({ id: "b", title: "B", migrations: [], ops: [], tools: [], forget: { wrote: () => { throw new Error("The folder is not there"); } } }),
  ], { async forget() { if (fails) throw new Error("no engine"); } });
  const run = ask("r1");
  await home.idle();
  assert.equal(outcome(run)!.reply, "SECRET");
  assert.deepEqual(home.forgetter.kept(ME), { chats: 1, wrote: ["a:1", "a:2", "a:3"].map((ref) => ({ ref, title: ref })) });

  const { stayed, finish } = home.forgetter.forget(ME, { pages: false, decided: true, take: ["a:1", "a:2"] });
  assert.deepEqual([stayed, [...there], outcome(run)!.reply, cleared], [[{ ref: "a:2", title: "a:2" }], ["a:2", "a:3"], undefined, []]);
  assert.ok(logged.some((line) => /b: .*The folder is not there/.test(line)));
  await assert.rejects(finish(), /no engine/);
  assert.deepEqual(accountsRead(home.world), [ME]);
  fails = false;
  // Access that Google ended: the answers are gone, and what Zirma wrote is still asked about.
  await home.forgetter.forget(ME, { pages: true, decided: false }).finish();
  assert.deepEqual([accountsRead(home.world), cleared, home.forgetter.kept(ME)], [[], [ME, ME], { chats: 0, wrote: ["a:2", "a:3"].map((ref) => ({ ref, title: ref })) }]);
});
