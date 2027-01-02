/** Which of the user's things say something of an account that was read (src/account-things.ts), and whom they may be
 * told to (`mayTell`, src/account-reads.ts). The accounts and the things are made up. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  askWith, carryThing, clearTold, CORE_MIGRATIONS, createRunDrain, followRefs, forModel, getRun, inSight, isGuarded, mayTell, mayTellChat, nameRef, noteAccountRead, openWorld, ownWords,
  recordDomainEvent, settleWork, submitRun, tellable, withWordsOf, wordsIn, workTaken, writtenBy, type World,
} from "../src/index.ts";

const ME = "me@example.com", THEM = "them@example.com";

function setup(t: TestContext) {
  const w = openWorld(":memory:", CORE_MIGRATIONS);
  t.after(() => w.close());
  let work = () => {}, count = 0;
  const drain = createRunDrain(w, {
    async submit(request) { await request.tools[0].execute({}, new AbortController().signal); return { reply: "ok" }; },
  }, { owner: "test", profiles: { assistant: { instructions: "", tools: [{ name: "work", label: "Work", description: "", parameters: { type: "object" }, execute: () => { work(); return "done"; } }] } } });
  /** A turn in which a tool does `does`. */
  const turn = async (does: () => void, conversationId?: string) => {
    work = does;
    const { run } = submitRun(w, { requestId: `r${++count}`, goal: "go on", profile: "assistant", ...(conversationId ? { conversationId } : {}) });
    await drain.kick();
    assert.equal(getRun(w, run.id).run.state, "completed");
    return getRun(w, run.id).run;
  };
  const wrote = (subject: string, more: { sameWords?: true } = {}) => w.tx(() => recordDomainEvent(w, { kind: `${subject.split(":")[0]}.updated`, subject, payload: {}, ...more }));
  return { w, turn, wrote };
}
/** What a model off the list may be told of these. */
const seen = (w: World, ...refs: string[]) => forModel(false, () => refs.filter((ref) => mayTell(w, ref)));

test("what a guarded conversation writes says something of the account; what any other writes, or the user, does not", async (t) => {
  const { w, turn, wrote } = setup(t);
  wrote("todo:mine");
  await turn(() => wrote("todo:plain"));
  // An account read through a client of the user's own binds nothing.
  await turn(() => { noteAccountRead(w, THEM, false); wrote("todo:own-client"); });
  const told = await turn(() => { wrote("todo:before"); noteAccountRead(w, ME, true); wrote("todo:told"); wrote("todo:touched", { sameWords: true }); });
  await turn(() => wrote("todo:later"), told.conversationId);
  assert.deepEqual(seen(w, "todo:mine", "todo:plain", "todo:own-client", "todo:before", "todo:told", "todo:touched", "todo:later"), ["todo:mine", "todo:plain", "todo:own-client", "todo:before", "todo:touched"]);
  // The user's own eyes are kept from nothing.
  assert.ok(mayTell(w, "todo:told"));
});

test("a service on the list is told, and the conversation it is told in is guarded from then on; finding a thing tells nothing yet", async (t) => {
  const { w, turn, wrote } = setup(t);
  const first = await turn(() => { noteAccountRead(w, ME, true); wrote("todo:told"); });
  const things = ["todo:told", "todo:mine"], refs = (one: string) => [one];

  const off = await turn(() => forModel(false, () => {
    assert.deepEqual(inSight(w, things, refs), ["todo:mine"]);
    assert.deepEqual(tellable(w, things, refs), { told: ["todo:mine"], left: 1 });
    assert.ok(!mayTell(w, "todo:mine", "todo:told"), "one of them is enough");
    assert.ok(!mayTellChat(w, first.conversationId));
  }));
  assert.ok(!isGuarded(w, off.conversationId));

  const found = await turn(() => forModel(true, () => { assert.deepEqual(inSight(w, things, refs), things); }));
  assert.ok(!isGuarded(w, found.conversationId));
  const on = await turn(() => forModel(true, () => { assert.deepEqual(tellable(w, things, refs), { told: things, left: 0 }); }));
  assert.ok(isGuarded(w, on.conversationId));
  const looked = await turn(() => forModel(true, () => { assert.ok(mayTellChat(w, first.conversationId)); }));
  assert.ok(isGuarded(w, looked.conversationId), "a past chat binds as a thing does");
  // What it writes in turn says it too.
  await turn(() => wrote("todo:second-hand"), on.conversationId);
  assert.deepEqual(seen(w, "todo:second-hand"), []);
});

test("a run asked with the words of such a thing is guarded before it is asked, and not if it was never asked", async (t) => {
  const { w, turn, wrote } = setup(t);
  await turn(() => { noteAccountRead(w, ME, true); wrote("note:Lunch"); });
  const run = await turn(() => {});
  assert.equal(askWith(w, run, ["note:Garden"]), null);
  const back = askWith(w, run, ["note:Garden", "note:Lunch"]);
  assert.ok(isGuarded(w, run.conversationId));
  back!();
  assert.ok(!isGuarded(w, run.conversationId));
  // Guarded already for another reason: taking it back leaves that.
  const other = await turn(() => noteAccountRead(w, ME, true));
  askWith(w, other, ["note:Lunch"])!();
  assert.ok(isGuarded(w, other.conversationId));
});

test("a page's words are in itself, in the names in its path, and in what it has of other things", async (t) => {
  const { w, turn, wrote } = setup(t);
  assert.deepEqual(ownWords("note:Goals/Garden"), ["note:Goals/Garden", "note:Goals#name", "note:Goals/Garden#name"]);
  assert.deepEqual(wordsIn("note:Goals/Garden"), [...ownWords("note:Goals/Garden"), "note:Goals/Garden#others", "note:Goals/Garden#named"]);
  await turn(() => { noteAccountRead(w, ME, true); wrote("link:told"); });
  // The user puts that link on a page: no run, no conversation, and only what the page has of others says it.
  withWordsOf(["link:told"], () => wrote("note:Garden"));
  withWordsOf(["link:mine"], () => wrote("note:Kitchen"));
  assert.deepEqual(seen(w, "note:Garden", "note:Garden#others", "note:Kitchen", "note:Kitchen#others"), ["note:Garden", "note:Kitchen", "note:Kitchen#others"]);
  // Nor are the words of a run that knows more put on it, by a link that says nothing.
  await turn(() => { noteAccountRead(w, ME, true); withWordsOf(["link:mine"], () => wrote("note:Attic")); });
  assert.deepEqual(seen(w, ...wordsIn("note:Attic")), wordsIn("note:Attic"));
});

test("it goes along when a page is renamed or its words are put elsewhere, and is gone once the user keeps the thing or it is taken", async (t) => {
  const { w, turn, wrote } = setup(t);
  const run = await turn(() => { noteAccountRead(w, ME, true); for (const ref of ["note:Lunch", nameRef("note:Lunch"), "note:Lunch/Soup", "note:Lunch#l1", "note:Lunches", "todo:told"]) wrote(ref); });
  followRefs(w, "note", { from: "Lunch", to: "Dinner", under: true });
  assert.deepEqual(seen(w, "note:Lunch", "note:Lunch#l1", "note:Lunch/Soup", nameRef("note:Lunch")), ["note:Lunch", "note:Lunch#l1", "note:Lunch/Soup", nameRef("note:Lunch")]);
  assert.deepEqual(seen(w, "note:Dinner", "note:Dinner#l1", "note:Dinner/Soup", nameRef("note:Dinner"), "note:Lunches"), []);
  carryThing(w, "todo:told", "note:List");
  assert.deepEqual(seen(w, "note:List", "todo:told"), []);
  // An answer of that conversation the user put on a page themself, and the words of a run that knows nothing.
  writtenBy(w, { conversation: run.conversationId }, "note:Put");
  writtenBy(w, { run: (await turn(() => {})).id }, "note:Plain");
  assert.deepEqual(seen(w, "note:Put", "note:Plain"), ["note:Plain"]);

  // The user said which go; one of them could not be reached yet, so it still says it. So does what they were not shown.
  clearTold(w, ME);
  settleWork(w, ME, { shown: ["note:Dinner", "note:Dinner/Soup", "note:List", "todo:told", "note:Put"], left: ["note:Dinner"] });
  assert.deepEqual(seen(w, "note:Dinner", "note:Dinner#l1", nameRef("note:Dinner"), "note:Dinner/Soup", "note:List", "todo:told", "note:Put", "note:Lunches"), ["note:Dinner/Soup", "note:List", "todo:told", "note:Put"]);
  workTaken(w, ME, ["note:Dinner"]);
  assert.deepEqual(seen(w, "note:Dinner", "note:Dinner#l1", nameRef("note:Dinner")), ["note:Dinner", "note:Dinner#l1", nameRef("note:Dinner")]);
});
