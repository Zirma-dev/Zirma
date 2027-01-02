/** Clearing what is kept of an account Zirma may no longer read (src/forget-account.ts), with something still at work. */
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { acceptProposal, accountsRead, claimNextRun, CORE_MIGRATIONS, finishRun, getRun, listOpenProposals, noteAccountRead, openWorld, submitRun, withCoreContext, type EnginePort } from "@zirma/core";
import { applyStep, assistantTools, defineModule, type GoogleService, type ModuleServices, type ZirmaModule } from "@zirma/module-kit";
import { createNotesModule } from "@zirma/module-notes";
import { accountForgetter } from "../src/forget-account.ts";
import { openHome } from "../src/index.ts";

const ME = "me@example.com";
function setup(t: TestContext, modules: ZirmaModule[], engine: Partial<EnginePort> = {}, services?: () => ModuleServices) {
  const logged: string[] = [];
  const home = openHome({
    dataDir: mkdtempSync(join(tmpdir(), "zirma-forget-")), modules, log: (message) => logged.push(message), ...(services ? { services } : {}),
    engine: { async submit() { noteAccountRead(home.world, ME, true); return { reply: "SECRET" }; }, ...engine },
  });
  t.after(() => home.close());
  const ask = (requestId: string, conversationId?: string) => { const { run } = submitRun(home.world, { requestId, goal: "x", profile: "assistant", ...(conversationId ? { conversationId } : {}) }); home.kick(); return run.id; };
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
  assert.deepEqual(home.forgetter.kept(ME), { chats: 1, wrote: ["a:1", "a:2", "a:3"].map((ref) => ({ ref, title: ref })), unseen: ["b"] });

  const { stayed, finish } = home.forgetter.forget(ME, { pages: false, decided: true, take: ["a:1", "a:2"] });
  assert.deepEqual([stayed, [...there], outcome(run)!.reply, cleared], [[{ ref: "a:2", title: "a:2" }], ["a:2", "a:3"], undefined, []]);
  assert.ok(logged.some((line) => /b: .*The folder is not there/.test(line)));
  await assert.rejects(finish(), /no engine/);
  assert.deepEqual(accountsRead(home.world), [ME]);
  fails = false;
  // Access that Google ended: the answers are gone, and what Zirma wrote is still asked about.
  await home.forgetter.forget(ME, { pages: true, decided: false }).finish();
  assert.deepEqual([accountsRead(home.world), cleared, home.forgetter.kept(ME)], [[], [ME, ME], { chats: 0, wrote: ["a:2", "a:3"].map((ref) => ({ ref, title: ref })), unseen: ["b"] }]);
});

test("Google ended the access and the conversation went on: that stays, whether the node starts again or the account is disconnected later", async (t) => {
  let reads = true;
  const { home, ask, outcome } = setup(t, [], { async submit() { if (reads) noteAccountRead(home.world, ME, true); return { reply: reads ? "SECRET" : "Something else" }; } });
  const { forget, kept } = home.forgetter;
  const told = ask("r1");
  await home.idle();
  await forget(ME, { pages: true, decided: false }).finish();
  reads = false;
  const { conversationId } = getRun(home.world, told).run, later = ask("r2", conversationId);
  await home.idle();
  const replies = () => [told, later].map((id) => outcome(id)!.reply);
  assert.deepEqual([kept(ME).chats, replies()], [0, [undefined, "Something else"]]);
  await forget(ME, { pages: true, decided: false }).finish();
  await forget(ME, { pages: true, decided: true }).finish();
  assert.deepEqual(replies(), [undefined, "Something else"]);

  // Connected again, and read again there: from that question on, and nothing before it.
  reads = true;
  const again = ask("r3", conversationId);
  await home.idle();
  assert.equal(kept(ME).chats, 1);
  await forget(ME, { pages: true, decided: true }).finish();
  assert.deepEqual([...replies(), outcome(again)!.reply, accountsRead(home.world)], [undefined, "Something else", undefined, []]);
});

test("an account connected again before the clearing was done keeps what is its new access's", async (t) => {
  const cleared: string[] = [];
  let connected = false, stop = () => {};
  const engine = new Promise<void>((resolve) => { stop = resolve; });
  const google = { accounts: () => (connected ? [{ email: ME, capabilities: ["calRead"] }] : []) } as unknown as GoogleService;
  const { home, ask, outcome } = setup(t, [defineModule({ id: "a", title: "A", migrations: [], ops: [], tools: [], forget: { account: (_world, account) => { cleared.push(account); } } })], { forget: () => engine }, () => ({ google }));
  const old = ask("r1");
  await home.idle();
  const finished = home.forgetter.forget(ME, { pages: true, decided: true }).finish();
  connected = true;
  const anew = ask("r2");
  await home.idle();
  stop();
  await finished;
  assert.deepEqual([[old, anew].map((id) => outcome(id)!.reply), cleared, accountsRead(home.world)], [[undefined, "SECRET"], [ME], [ME]]);
});

test("a note changed on the user's yes can still be chosen after Google ended the access, and goes once its folder can be reached", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "zirma-forget-notes-")), away = `${root}-away`;
  const notes = createNotesModule({ defaultRoot: root }), logged: string[] = [];
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations]);
  t.after(() => w.close());
  writeFileSync(join(root, "Trip.md"), "My own line.\n");
  notes.library(w);
  await notes.sync!.run(w, {}, new AbortController().signal);
  const text = () => notes.library(w).library.read("Trip")?.text;
  const forgetter = accountForgetter({ world: w, modules: [notes], engine: {}, settled: async () => {}, log: (message) => logged.push(message) });
  const { run } = submitRun(w, { requestId: "r1", goal: "Plan", profile: "assistant", context: { view: "note.list", open: { id: "Trip" } } });
  claimNextRun(w, "test");
  await withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, async () => {
    noteAccountRead(w, ME, true);
    await assistantTools(w, [notes]).find((tool) => tool.name === "propose")!.execute({ title: "Plan", summary: "", calls: [{ tool: "note_edit", params: { page: "Trip", find: "My own line.", replace: "My own line. Meet Sam at ten.", reason: "Plan" } }] }, new AbortController().signal);
  });
  finishRun(w, run.id, "test", { status: "completed", reply: "Proposed" });
  const [proposal] = listOpenProposals(w);
  acceptProposal(w, proposal.id, (step) => { applyStep(w, [notes], step); });
  assert.match(text()!, /Meet Sam/);

  const wrote = [{ ref: "note:Trip", title: "Trip" }];
  assert.deepEqual(forgetter.kept(ME).wrote, wrote);
  await forgetter.forget(ME, { pages: true, decided: false }).finish();
  assert.deepEqual([forgetter.kept(ME), listOpenProposals(w)], [{ chats: 0, wrote }, []]);

  // The disk with the notes is not there now: that is said, not taken for a page that is gone.
  renameSync(root, away);
  assert.deepEqual(forgetter.kept(ME), { chats: 0, wrote: [], unseen: ["note"] });
  const going = forgetter.forget(ME, { pages: true, decided: true, take: ["note:Trip"] });
  assert.deepEqual(going.stayed, [{ ...wrote[0], later: true }]);
  await going.finish();
  forgetter.again();
  renameSync(away, root);
  assert.match(text()!, /Meet Sam/);
  assert.deepEqual(forgetter.kept(ME), { chats: 0, wrote: [] }, "the user has said what goes, and is not asked again");
  forgetter.again();
  assert.equal(text(), "My own line.\n");
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM core_account_work").get()!.n, 0);
  assert.ok(logged.some((line) => /folder cannot be reached/.test(line)));
});
