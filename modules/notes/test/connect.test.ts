/** Connect (docs/design/notes-study.md 5, 6.5.2): a conversation about some pages reads only those pages and the files in
 * them unless the model says the user allowed more; saving it as a page is one permit, one run, one new page of the
 * user's, every line of it pointing back to a page, a file's page or the conversation, checked here. The model is a
 * stand-in; every library is a temporary folder of made-up pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimNextRun, conversationsAbout, CORE_MIGRATIONS, finishRun, getRun, interruptOrphanedRuns, isGuarded, openTicket, openWorld, submitRun, tidyWorld, withCoreContext, type RunToolContext, type World } from "@zirma/core";
import { jobProfiles, runTools, type ModuleServices } from "@zirma/module-kit";
import { askConnect, connectStarted, connectStates, createNotesModule, type ConnectAsk } from "../src/index.ts";
import { movePage } from "../src/domain.ts";
import { retryConnect, scopeFor } from "../src/connect.ts";

const SCOPE = { title: "Connect: Machine learning", pages: ["Machine learning/Lecture 1", "Machine learning/Lecture 2"] };

/** A conversation the user had about the pages: its one turn taken up, answered and ended, as the executor does it. */
function talked(world: World, requestId: string, goal: string, reply: string) {
  const run = submitRun(world, { requestId, goal, profile: "assistant", context: { view: "note.list", scope: SCOPE } }).run;
  assert.equal(claimNextRun(world, "test")?.id, run.id, "the executor takes up this run");
  finishRun(world, run.id, "test", { status: "completed", reply });
  return run;
}

async function setup({ path = ":memory:", locale = "en", migrations }: { path?: string; locale?: "zh" | "en"; migrations?(all: ReturnType<typeof createNotesModule>["migrations"]): ReturnType<typeof createNotesModule>["migrations"] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "zirma-connect-test-"));
  const module = createNotesModule({ defaultRoot: root, readPdf: async (bytes) => { const pages = Buffer.from(bytes).toString("utf8").replace(/^%PDF\n?/, "").split("\f"); return { pages, total: pages.length }; } });
  const world: World = openWorld(path, [...CORE_MIGRATIONS, ...(migrations ? migrations(module.migrations) : module.migrations)]);
  world.db.prepare("INSERT OR REPLACE INTO core_settings (key, value, updated_at) VALUES ('locale', ?, '2026-01-01T00:00:00Z')").run(JSON.stringify(locale));
  const { library, id } = module.library(world);
  const put = (path: string, text: string) => { mkdirSync(join(root, ...path.split("/").slice(0, -1)), { recursive: true }); writeFileSync(join(root, ...path.split("/")), text); };
  put("Machine learning.md", "A course.\n");
  put("Machine learning/Lecture 1.md", "Linear regression: least squares.\n\n![[L1 slides.pdf]]\n");
  put("Machine learning/Lecture 2.md", "Support vector machines: the widest margin. ?? Why only the support vectors\n");
  put("Lecture 2.md", "A note of the same name from another course.\n");
  put("Machine learning/Lecture 3.md", "Decision trees: information gain.\n");
  put("Attachments/L1 slides.pdf", "%PDF\nThe loss of linear regression is the squared error: square the vertical distance of every point to the line and add them up, the smaller the better.\fGradient descent goes step by step: each step moves a little the way the loss falls fastest, and the learning rate sets how far.");
  put("Attachments/L3 slides.pdf", "%PDF\nA decision tree splits by information gain: each time it picks the question that makes both sides purest, until a leaf holds one class only.");
  put("Machine learning/Lecture 3.md", "Decision trees: information gain.\n\n![[L3 slides.pdf]]\n");
  await module.sync!.run(world, {} as ModuleServices, new AbortController().signal);
  /** A run made and leased the way the home node makes one: in a conversation about the pages, or a save's. */
  const running = (requestId: string, profile: string, context?: unknown) => {
    const run = submitRun(world, { requestId, goal: "x", profile, ...(context ? { context } : {}) }).run;
    assert.equal(claimNextRun(world, "test")?.id, run.id, "the executor takes up this run");
    return run;
  };
  const chat = (run: string, name: string, params: Record<string, unknown>) => withCoreContext({ actor: "alfred", run: { id: run, owner: "test" } },
    async () => String(await runTools(world, [module]).find((one) => one.name === name)!.execute(params, new AbortController().signal)));
  const job = (run: string, name: string, params: Record<string, unknown>, listed = false) => withCoreContext({ actor: "alfred", run: { id: run, owner: "test" } },
    async () => String(await jobProfiles(world, [module])["note-connect"].tools.find((one) => one.name === name)!.execute(params, new AbortController().signal, { listed } as RunToolContext)));
  /** A save's run started the way the home node's `startJob` starts it: the run, its ticket, then the module told. */
  const saving = (asked: ConnectAsk, requestId: string) => {
    assert.ok(asked.ok);
    const run = running(requestId, "note-connect").id;
    connectStarted(world, asked, openTicket(world, { module: module.id, job: "connect", subject: asked.id, run, now: world.now() }).id);
    return run;
  };
  return { root, module, world, library, libraryId: id, running, chat, job, saving };
}

test("in a conversation about some pages, search, read and list stay within them and their files, unless the user said to look outside", async () => {
  const { world, libraryId, running, chat } = await setup();
  const run = running("talk-1", "assistant", { view: "note.list", scope: SCOPE }).id;
  const scope = scopeFor(world, libraryId, run)!;
  assert.deepEqual([...scope.pages], SCOPE.pages);
  assert.deepEqual([...scope.files], ["Attachments/L1 slides.pdf"], "the files put in those pages, not in others");

  assert.match(await chat(run, "note_search", { query: "margin" }), /\[\[Machine learning\/Lecture 2\]\]/);
  assert.match(await chat(run, "note_search", { query: "gradient descent" }), /Attachments\/L1 slides\.pdf, p\.2/);
  // The third lecture and its file are outside: not found, and said so.
  assert.match(await chat(run, "note_search", { query: "decision tree" }), /^Nothing in the 2 pages this conversation is about matches that/);
  assert.match(await chat(run, "note_search", { query: "information gain", outside: true }), /^Outside the pages[\s\S]*\[\[Machine learning\/Lecture 3\]\]/);
  assert.match(await chat(run, "note_read", { page: "Machine learning/Lecture 3" }), /is not among the pages this conversation is about/);
  assert.match(await chat(run, "note_read", { page: "L3 slides.pdf" }), /is not among the pages/);
  assert.match(await chat(run, "note_read", { page: "[[Machine learning/Lecture 2]]" }), /Support vector machines/);
  assert.match(await chat(run, "note_read", { page: "Lecture 2" }), /is not among the pages/);
  assert.match(await chat(run, "note_read", { page: "L1 slides.pdf", pages: "2" }), /Gradient descent/);
  assert.match(await chat(run, "note_read", { page: "Machine learning/Lecture 3", outside: true }), /Decision trees/);
  const listed = await chat(run, "note_list", {});
  assert.match(listed, /^The 2 pages this conversation is about:\n- \[\[Machine learning\/Lecture 1\]\]/);
  assert.doesNotMatch(listed, /Lecture 3/);

  // An ordinary conversation reads all of the notes, as before.
  const plain = running("talk-2", "assistant").id;
  assert.match(await chat(plain, "note_search", { query: "decision tree" }), /Lecture 3/);
});

test("saving a conversation: a line without a source is sent back, the page is written once in the user's layer with the conversation linked", async () => {
  const { world, root, job, saving } = await setup({ locale: "zh" });
  const talk = talked(world, "talk", "Why only the support vectors?", "Because every other point has a multiplier of zero.");

  assert.deepEqual(askConnect(world, { conversation: "nope", pages: SCOPE.pages, title: "Machine learning · overview", parent: "Machine learning" }, "zh"), { ok: false, reason: "conversation" });
  assert.deepEqual(askConnect(world, { conversation: talk.conversationId, pages: ["No such page"], title: "x", parent: null }, "zh"), { ok: false, reason: "pages" });
  assert.deepEqual(askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "x", parent: "zirma_notes/About you" }, "zh"), { ok: false, reason: "parent" });
  const asked = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "Machine learning · overview", parent: "Machine learning" }, "zh");
  assert.ok(asked.ok);
  assert.match(asked.goal, /about 2 pages of their notes as one new page of theirs, named "Machine learning · overview"/);
  assert.match(asked.goal, /## 骨架/);
  assert.deepEqual(connectStates(world), [], "nothing is kept until its run starts");
  const run = saving(asked, "connect-1");

  // It reads the one conversation, and within the pages.
  assert.match(await job(run, "note_conversation_read", {}), /<conversation>\nUser: Why only the support vectors\?\n\S+: Because every other point has a multiplier of zero.\n<\/conversation>/);
  assert.match(await job(run, "note_read", { page: "Machine learning/Lecture 3" }), /is not among the pages/);
  // One that read the user's Google account is told to an AI service that may hear of it, and to no other.
  world.db.prepare("INSERT INTO core_account_reads (conversation_id, account, first_run_id, guarded, read_at) VALUES (?, 'me@example.com', ?, 1, '2026-12-01T00:00:00Z')").run(talk.conversationId, talk.id);
  assert.match(await job(run, "note_conversation_read", {}), /^The conversation read the user's Google account.*cannot be read here/);
  assert.match(await job(run, "note_conversation_read", {}, true), /<conversation>\nUser: Why only the support vectors/);
  assert.ok(isGuarded(world, getRun(world, run).run.conversationId), "the save's own has read it then");

  const page = [
    "## In one line", "", "- The first two lectures: linear regression and support vector machines [[Machine learning/Lecture 1]]", "",
    "## The outline", "", "- The loss of linear regression is the squared error [[L1 slides.pdf#page=1|p.1]]", "  - The widest margin [[Machine learning/Lecture 2]]", "",
    "## What you asked", "", "- Why only the support vectors: the other multipliers are zero（对话）",
  ].join("\n");
  const loose = `${page}\n- A very important line\n- Read about decision trees too [[Machine learning/Lecture 3]]`;
  assert.match(await job(run, "note_connect_write", { text: loose }), /^Not written yet: 2 line\(s\) end with no source[\s\S]*"- A very important line"/);
  const badLinks = "- A page of the same name [[Lecture 2]]\n- A page number that is not there [[L1 slides.pdf#page=999|p.999]]";
  assert.match(await job(run, "note_connect_write", { text: badLinks }), /^Not written yet: 2 line\(s\)/);
  assert.match(await job(run, "note_connect_write", { text: page }), /^Wrote \[\[Machine learning\/Machine learning · overview\]\]\.$/);
  const written = readFileSync(join(root, "Machine learning", "Machine learning · overview.md"), "utf8");
  assert.match(written, new RegExp(`the other multipliers are zero \\[对话\\]\\(#p=core\\.chat&c=${talk.conversationId}\\)`));
  assert.match(written, /The widest margin \[\[Machine learning\/Lecture 2\]\]/);
  assert.match(await job(run, "note_connect_write", { text: page }), /^You were not asked/, "once");
  assert.deepEqual(connectStates(world).map((one) => [one.state, one.page, one.dropped]), [["done", "Machine learning/Machine learning · overview", 0]]);
  const history = world.db.prepare("SELECT actor, extra, run_id, conversation_id FROM note_history WHERE page = ?").get("Machine learning/Machine learning · overview")!;
  assert.equal(history.actor, "alfred");
  assert.match(history.extra as string, /Zirma 从《Connect: Machine learning》存成了这一页/);
  // The page is the conversation's (notes-agent.md 3.10 #4): its history, its marks and the conversation's refs say so.
  assert.equal(history.conversation_id, talk.conversationId);
  assert.equal(history.run_id, run);
  const marks = world.db.prepare("SELECT DISTINCT conversation_id FROM note_marks WHERE page = ?").all("Machine learning/Machine learning · overview");
  assert.deepEqual(marks.map((row) => row.conversation_id), [talk.conversationId]);
  assert.deepEqual(conversationsAbout(world, "note", "Machine learning/Machine learning · overview").map((one) => [one.id, one.how]), [[talk.conversationId, "wrote"]]);
});

test("lines that still name no source after being sent back twice are left out, and the count is told", async () => {
  const { world, job, saving } = await setup();
  const talk = talked(world, "talk", "Give me the gist", "Two lectures.");
  const asked = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "Overview", parent: null, ask: "Only the formulas" }, "en");
  assert.ok(asked.ok);
  assert.match(asked.goal, /<wanted>\nOnly the formulas\n<\/wanted>/);
  const run = saving(asked, "connect-2");
  const text = "- Squared error [[L1 slides.pdf#page=1|p.1]]\n- No source";
  await job(run, "note_connect_write", { text });
  await job(run, "note_connect_write", { text });
  assert.match(await job(run, "note_connect_write", { text }), /^Wrote \[\[Overview\]\]; left out 1 line\(s\) with no source\.$/);
  assert.deepEqual(connectStates(world).map((one) => [one.state, one.dropped]), [["done", 1]]);
});

test("a page renamed or moved since the conversation began is still in its scope, read by its old name or its new one", async () => {
  const { world, library, libraryId, running, chat } = await setup();
  const run = running("talk-r", "assistant", { view: "note.list", scope: SCOPE }).id;
  movePage(world, library, { id: "Machine learning/Lecture 2", title: "Lecture 2 Support vector machines" });
  const scope = scopeFor(world, libraryId, run)!;
  assert.ok(scope.pages.has("Machine learning/Lecture 2 Support vector machines"));
  assert.match(await chat(run, "note_read", { page: "Machine learning/Lecture 2" }), /Support vector machines: the widest margin/, "by the name the conversation knows");
  assert.match(await chat(run, "note_read", { page: "Machine learning/Lecture 2 Support vector machines" }), /Support vector machines: the widest margin/);
  assert.match(await chat(run, "note_search", { query: "margin" }), /\[\[Machine learning\/Lecture 2 Support vector machines\]\]/);
  // The course itself moved under another page: the lectures in it follow.
  movePage(world, library, { id: "Machine learning", parent: null, title: "ML 2026" });
  assert.match(await chat(run, "note_read", { page: "Machine learning/Lecture 1" }), /Linear regression/);
});

test("a save that ended without a page is asked again as it was; the old one is put away once the new one starts", async () => {
  const { world, saving } = await setup();
  const talk = talked(world, "talk", "Give me the gist", "Two lectures.");
  const first = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "Overview", parent: "Machine learning", ask: "Only the formulas" }, "en");
  assert.ok(first.ok);
  const run = saving(first, "connect-r1");
  assert.deepEqual(retryConnect(world, first.id, "en"), { ok: false, reason: "not_failed" }, "only one that failed");
  finishRun(world, run, "test", { status: "failed", error: "model unavailable" });
  assert.deepEqual(connectStates(world).map((one) => one.state), ["failed"]);
  const again = retryConnect(world, first.id, "en");
  assert.ok(again.ok);
  assert.notEqual(again.id, first.id);
  assert.match(again.goal, /<wanted>\nOnly the formulas\n<\/wanted>/, "with the same wish");
  assert.deepEqual(connectStates(world).map((one) => one.state), ["failed"], "kept until the new one's run starts");
  saving(again, "connect-r2");
  assert.deepEqual(connectStates(world).map((one) => [one.id === again.id, one.state]), [[true, "running"]], "the failed one is put away");
  tidyWorld(world, { now: Date.now() + 40 * 86_400_000 });
  assert.deepEqual(world.db.prepare("SELECT id FROM note_connect").all().map((row) => row.id), [again.id], "a month on, the one put away goes with its ticket");
});

test("a save whose run the home node lost in a restart says so at once, with nothing else happening", async () => {
  const { world, job, saving } = await setup();
  const talk = talked(world, "talk", "Give me the gist", "Two lectures.");
  const asked = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "Overview", parent: null }, "en");
  const run = saving(asked, "connect-lost");
  assert.deepEqual(connectStates(world).map((one) => one.state), ["running"]);
  // The home node starts again: the run it was leased to is over, and no module hears of it.
  assert.equal(interruptOrphanedRuns(world, "home-2"), 1);
  assert.deepEqual(connectStates(world).map((one) => one.state), ["failed"]);
  assert.match(await job(run, "note_connect_write", { text: "- Squared error [[L1 slides.pdf#page=1|p.1]]" }), /^You were not asked/, "and its run may not write any more");
  assert.ok(retryConnect(world, asked.ok ? asked.id : "", "en").ok, "it can be asked again");
});

test("a page that could not be put leaves the save open for the run to try again; a run that stops without one has not saved", async () => {
  const { world, job, saving } = await setup();
  const talk = talked(world, "talk-into", "Why only the support vectors?", "Because every other point has a multiplier of zero.");
  const asked = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "x", parent: null, into: "Machine learning" }, "en");
  const run = saving(asked, "connect-put");
  const twice = "## Support vectors\n\n- The other multipliers are zero (chat)\n- The other multipliers are zero (chat)";
  assert.match(await job(run, "note_connect_write", { text: twice }), /^Not written/);
  assert.deepEqual(connectStates(world).map((one) => one.state), ["running"]);
  finishRun(world, run, "test", { status: "completed", reply: "done" });
  assert.deepEqual(connectStates(world).map((one) => one.state), ["failed"], "a run that ended with no page written");
});

test("the page and its save are one: when the save cannot be marked done, no page is left, and the next try makes one page", async () => {
  const { world, root, job, saving } = await setup();
  const talk = talked(world, "talk-one", "Why only the support vectors?", "Because every other point has a multiplier of zero.");
  const before = readFileSync(join(root, "Machine learning.md"), "utf8");
  const text = "- The other multipliers are zero (chat)";
  const stop = () => world.db.exec("CREATE TRIGGER stop BEFORE UPDATE OF page ON note_connect BEGIN SELECT RAISE(ABORT, 'stopped here'); END");
  const go = () => world.db.exec("DROP TRIGGER stop");

  const made = saving(askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "Overview", parent: "Machine learning" }, "en"), "connect-new");
  stop();
  await assert.rejects(job(made, "note_connect_write", { text }), /stopped here/);
  assert.equal(existsSync(join(root, "Machine learning", "Overview.md")), false, "no page without its save");
  assert.deepEqual(connectStates(world).map((one) => one.state), ["running"]);
  go();
  assert.match(await job(made, "note_connect_write", { text }), /^Wrote \[\[Machine learning\/Overview\]\]\.$/, "under its own name, not a second one");

  const added = saving(askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "x", parent: null, into: "Machine learning" }, "en"), "connect-add");
  stop();
  await assert.rejects(job(added, "note_connect_write", { text }), /stopped here/);
  assert.equal(readFileSync(join(root, "Machine learning.md"), "utf8"), before, "the page it goes into is as it was");
  go();
  assert.match(await job(added, "note_connect_write", { text }), /^Added 1 block\(s\)/);
});

test("saves kept before job tickets move onto them as they stand, a save whose run is already over shown as not done", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "zirma-connect-old-")), "world.sqlite");
  const before = await setup({ path, migrations: (all) => all.filter((one) => one.id !== "note:24") });
  const talk = talked(before.world, "talk", "Give me the gist", "Two lectures.");
  const going = before.running("connect-going", "note-connect").id;
  const lost = before.running("connect-lost", "note-connect").id;
  before.world.tx(() => interruptOrphanedRuns(before.world, "home-2"));
  const kept = before.running("connect-kept", "note-connect").id;
  const save = before.world.db.prepare(`INSERT INTO note_connect (id, conversation, pages, title, parent, locale, state, run, page, at)
    VALUES (?, ?, '["Machine learning/Lecture 1"]', ?, NULL, 'en', ?, ?, ?, ?)`);
  save.run("s-going", talk.conversationId, "Still going", "running", kept, null, "2026-12-01T00:00:01Z");
  save.run("s-lost", talk.conversationId, "Lost in a restart", "running", lost, null, "2026-12-01T00:00:02Z");
  save.run("s-done", talk.conversationId, "Made", "done", going, "Overview", "2026-12-01T00:00:03Z");
  save.run("s-failed", talk.conversationId, "Did not work", "failed", null, null, "2026-12-01T00:00:04Z");
  save.run("s-closed", talk.conversationId, "Put away", "closed", null, null, "2026-12-01T00:00:05Z");
  save.run("s-never", talk.conversationId, "Never started", "running", null, null, "2026-12-01T00:00:06Z");
  before.world.close();

  const { world, job } = await setup({ path });
  assert.deepEqual(connectStates(world).map((one) => [one.title, one.state, one.page]), [
    ["Never started", "failed", null], ["Did not work", "failed", null], ["Made", "done", "Overview"], ["Lost in a restart", "failed", null], ["Still going", "running", null],
  ]);
  assert.match(await job(kept, "note_connect_write", { text: "- Squared error [[L1 slides.pdf#page=1|p.1]]" }), /^Wrote \[\[Still going\]\]\.$/, "the one still going may write");
  assert.ok(retryConnect(world, "s-lost", "en").ok, "a lost one can be asked again");
});

test("put into this page: the conversation goes at the end of a page that exists, through the one guarded write, the page's words untouched", async () => {
  const { world, root, job, saving } = await setup();
  const talk = talked(world, "talk-into", "Why only the support vectors?", "Because every other point has a multiplier of zero.");

  assert.deepEqual(askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "x", parent: null, into: "zirma_notes/About you" }, "en"), { ok: false, reason: "into" });
  assert.deepEqual(askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "x", parent: null, into: "No such page" }, "en"), { ok: false, reason: "into" });
  // Into a page that is not among the conversation's: it is read too, so what it says is not said again.
  const asked = askConnect(world, { conversation: talk.conversationId, pages: SCOPE.pages, title: "ignored", parent: null, into: "Machine learning" }, "en");
  assert.ok(asked.ok);
  assert.equal(asked.title, "Machine learning", "named by the page");
  assert.match(asked.goal, /into their page \[\[Machine learning\]\]/);
  const run = saving(asked, "connect-into");
  assert.match(await job(run, "note_read", { page: "Machine learning" }), /A course/);

  const twice = "## Support vectors\n\n- The other multipliers are zero (chat)\n- The other multipliers are zero (chat)";
  assert.match(await job(run, "note_connect_write", { text: twice }), /^Not written: these would stand twice in a row/);
  const added = "## Support vectors\n\n- The other multipliers are zero (chat)\n- The widest margin [[Machine learning/Lecture 2]]";
  assert.match(await job(run, "note_connect_write", { text: added }), /^Added 3 block\(s\) to \[\[Machine learning\]\]\.$/);
  const written = readFileSync(join(root, "Machine learning.md"), "utf8");
  assert.match(written, /^A course\.\n\n## Support vectors\n\n- The other multipliers are zero \[chat\]\(#p=core\.chat&c=/, "the page's own words first, as they were");
  assert.deepEqual(connectStates(world).map((one) => [one.state, one.page, one.into]), [["done", "Machine learning", true]]);
  const history = world.db.prepare("SELECT actor, summary, conversation_id FROM note_history WHERE page = ? ORDER BY rowid DESC LIMIT 1").get("Machine learning")!;
  assert.deepEqual([history.actor, history.summary, history.conversation_id], ["alfred", "put", talk.conversationId]);
});
