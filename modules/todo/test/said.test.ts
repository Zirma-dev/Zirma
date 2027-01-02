import assert from "node:assert/strict";
import { test } from "node:test";
import { claimNextRun, CORE_MIGRATIONS, finishRun, openWorld, submitRun, withCoreContext, type World } from "@zirma/core";
import { invokeOp, moduleMigrations, Refused, runTools } from "@zirma/module-kit";
import { addTodo, asTyped, listTodos, mirrorCalendar, setTodoSettings, takeBackTodo, todoModule, updateTodo, type SourceEvent } from "../src/index.ts";

function world(): World {
  return openWorld(":memory:", [...CORE_MIGRATIONS, ...moduleMigrations([todoModule])]);
}
const WORDS = "Going out for brunch on Saturday morning, keep the time until 1 free";
/** Local wall-clock times, as the calendar module pins them (an instant). */
const at = (local: string) => new Date(local).toISOString();
interface Step { op: string; input: { title: string; when: { start: string; end: string } | { date: string; endDate: string }; repeat?: { every: string } }; preview: string }
const event = (title: string, start: string, end: string): Step => ({ op: "calendar.add", input: { title, when: { start: at(start), end: at(end) } }, preview: title });
/** What `act` answers as a run whose message was put down as `todo`. It is handed a way to do something as that run,
 * so that what happens between two of the run's steps can be done outside it, as by the user or another run. */
function asRun<T>(w: World, todo: string | null, act: (own: <R>(step: () => R) => R) => T): T {
  const context = todo ? { view: "todo.list", selection: { id: `todo:${todo}`, action: "landed" } } : { view: "todo.list" };
  const { run } = submitRun(w, { requestId: `r-${Math.random().toString(36).slice(2)}aaaaaaaa`, goal: WORDS, profile: "assistant", context });
  // A run writes only while it holds its lease, as one being worked on does.
  claimNextRun(w, "test");
  const result = act((step) => withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, step));
  finishRun(w, run.id, "test", { status: "completed", reply: "" });
  return result;
}
/** What the todo module does when the acting run proposes these steps. */
const propose = (w: World, steps: Step[]) => todoModule.proposed!(w, { id: "p1", steps, replaced: [] }) || undefined;
/** What it does when a run whose message was put down as `todo` proposes them, and does nothing else. */
const proposedBy = (w: World, todo: string | null, steps: Step[]) => asRun(w, todo, (own) => own(() => propose(w, steps)));
/** Calls one of the todo tools as the model does, by name. */
const call = (w: World, name: string, params: Record<string, unknown>) =>
  String(runTools(w, [todoModule]).find((tool) => tool.name === name)!.execute(params, new AbortController().signal));

test("a line put down as typed keeps the user's words when its title is made the thing itself", () => {
  const w = world();
  const added = invokeOp(w, [todoModule], { op: "todo.add", requestId: "add-0001-aaaaaaaa", input: { title: WORDS, said: WORDS, due: "2026-12-18" } }) as { result: { id: string; said?: string } };
  const { id } = added.result;
  assert.equal(added.result.said, WORDS);
  assert.ok(asTyped(listTodos(w)[0]), "its title is still the sentence");
  updateTodo(w, { id }, { title: "Brunch", due: "2026-12-19", at: "09:00" });
  const [todo] = listTodos(w);
  assert.deepEqual([todo.title, todo.said, todo.due, todo.at], ["Brunch", WORDS, "2026-12-19", "09:00"]);
  assert.ok(!asTyped(todo));
  assert.ok(!asTyped(addTodo(w, { title: "Buy milk" }).todo), "a todo written any other way was never as typed");
});

/** A run whose message was put down as `todo` calls todo_take_back with `id`, as the model wrote it. */
function takenBackBy(w: World, todo: string | null, id: string): string {
  const context = todo ? { view: "todo.list", selection: { id: `todo:${todo}`, action: "landed" } } : { view: "todo.list" };
  const { run } = submitRun(w, { requestId: `r-${Math.random().toString(36).slice(2)}aaaaaaaa`, goal: "Bought the milk", profile: "assistant", context });
  claimNextRun(w, "test");
  const said = withCoreContext({ actor: "alfred", run: { id: run.id, owner: "test" } }, () => {
    const tool = runTools(w, [todoModule]).find((candidate) => candidate.name === "todo_take_back")!;
    assert.equal(tool.permission, undefined, "taken back without asking");
    return String(tool.execute({ id }, new AbortController().signal));
  });
  finishRun(w, run.id, "test", { status: "completed", reply: "" });
  return said;
}

test("a todo is taken back only while it is still as typed, untouched, and was put down a moment ago", () => {
  const w = world();
  const typed = addTodo(w, { title: "Bought the milk", said: "Bought the milk", due: "2026-12-18" }).todo;
  const plain = addTodo(w, { title: "Buy milk" }).todo;
  const fixed = addTodo(w, { title: WORDS, said: WORDS }).todo;
  updateTodo(w, { id: fixed.id }, { title: "Brunch" });
  // Its words are as typed, but its day and hour were set by hand: changed all the same.
  const moved = addTodo(w, { title: "Handed in the report", said: "Handed in the report", due: "2026-12-18" }).todo;
  updateTodo(w, { id: moved.id }, { due: "2026-12-23", at: "17:00" });

  const refused = (pattern: RegExp) => (error: unknown) => error instanceof Refused && error.code === "state" && pattern.test(error.message);
  assert.throws(() => takeBackTodo(w, plain.id), refused(/not a todo just put down as typed/));
  assert.throws(() => takeBackTodo(w, fixed.id), refused(/not a todo just put down as typed/), "one Zirma or the user has changed stays");
  assert.throws(() => takeBackTodo(w, moved.id), refused(/not a todo just put down as typed/), "also one whose title was left alone");
  assert.throws(() => takeBackTodo(w, typed.id, Date.now() + 11 * 60_000), refused(/todo_delete/), "one the user has had for a while is theirs");
  assert.equal(listTodos(w).length, 4);

  // As the run calls it, with the id as the message names it.
  assert.match(takenBackBy(w, typed.id, `todo:${typed.id}`), /Taken back "Bought the milk"/);
  assert.deepEqual(listTodos(w).map((todo) => todo.title), ["Buy milk", "Brunch", "Handed in the report"]);
});

test("a run takes back only the todo its own message was put down as, whatever id it names", () => {
  const w = world();
  const mine = addTodo(w, { title: "Bought the milk", said: "Bought the milk", due: "2026-12-18" }).todo;
  const other = addTodo(w, { title: "Bought the bread", said: "Bought the bread", due: "2026-12-18" }).todo;

  // Another line's todo, just as fresh and as typed: not this run's to take back. Nor anything for a run whose
  // message was not put down at all, or outside a run.
  assert.match(takenBackBy(w, mine.id, other.id), /"Bought the bread" is not the todo this message was put down as.*todo_delete/);
  assert.match(takenBackBy(w, null, mine.id), /not the todo this message was put down as/);
  const tool = runTools(w, [todoModule]).find((candidate) => candidate.name === "todo_take_back")!;
  assert.match(String(tool.execute({ id: mine.id }, new AbortController().signal)), /not the todo this message was put down as/);
  assert.equal(listTodos(w).length, 2);

  // Its own, changed by hand while it was reading (the title left alone): kept, and said to need the user's yes.
  updateTodo(w, { id: mine.id }, { due: "2026-12-23", at: "17:00" });
  assert.match(takenBackBy(w, mine.id, mine.id), /not a todo just put down as typed.*todo_delete/);
  assert.equal(listTodos(w).length, 2);

  assert.match(takenBackBy(w, other.id, other.id), /Taken back "Bought the bread"/);
  assert.deepEqual(listTodos(w).map((todo) => todo.title), ["Bought the milk"]);
});

test("a todo put down from a device comes back with its revision, which a later change must still match", () => {
  const w = world();
  const added = invokeOp(w, [todoModule], { op: "todo.add", requestId: "add-0002-aaaaaaaa", input: { title: "Hand in the report tomorrow", said: "Hand in the report tomorrow", due: "2026-12-18" } }) as { result: { id: string; revision: string } };
  const { id, revision } = added.result;
  assert.match(revision, /^[0-9a-f]{16}$/);
  // Changed by hand meanwhile: a change made for the todo as it was put down is refused, and the hand's stays.
  updateTodo(w, { id }, { title: "Send the final draft after feedback", due: "2026-12-23" });
  assert.throws(() => updateTodo(w, { id, revision }, { title: "Hand in the report", due: "2026-12-19" }), /Task changed/);
  assert.deepEqual(listTodos(w).map((todo) => [todo.title, todo.due]), [["Send the final draft after feedback", "2026-12-23"]]);
  // Untouched: it goes in.
  const second = (invokeOp(w, [todoModule], { op: "todo.add", requestId: "add-0003-aaaaaaaa", input: { title: "Meeting the day after tomorrow", said: "Meeting the day after tomorrow", due: "2026-12-18" } }) as { result: { id: string; revision: string } }).result;
  updateTodo(w, { id: second.id, revision: second.revision }, { title: "Meeting", due: "2026-12-20" });
  assert.equal(listTodos(w).find((todo) => todo.id === second.id)!.title, "Meeting");
});

test("the event proposed for a line put down as typed takes that line's todo, once", () => {
  const w = world();
  const landed = addTodo(w, { title: WORDS, said: WORDS, due: "2026-12-18" }).todo;
  const brunch = event("Brunch", "2026-12-19T09:00", "2026-12-19T13:00"), visa = event("Visa interview", "2026-12-20T10:00", "2026-12-20T11:00");
  assert.match(String(proposedBy(w, landed.id, [brunch, visa])), /now this event's.*\n.*was added/s);
  assert.deepEqual(listTodos(w).map((todo) => [todo.id === landed.id, todo.title, todo.due, todo.at, todo.said]), [
    [true, "Brunch", "2026-12-19", "09:00", WORDS],
    [false, "Visa interview", "2026-12-20", "10:00", undefined],
  ]);

  // Made right already (the run renamed it first): it is not taken for another event.
  const dinner = event("Dinner with Leo", "2026-12-20T18:30", "2026-12-20T20:00");
  assert.match(String(proposedBy(w, landed.id, [dinner])), /was added/);
  assert.equal(listTodos(w).length, 3);

  // A run whose message was not put down leaves a todo as typed alone, whoever typed it.
  const other = addTodo(w, { title: "Meet Alex tomorrow at 3pm", said: "Meet Alex tomorrow at 3pm", due: "2026-12-18" }).todo;
  assert.match(String(proposedBy(w, null, [event("Meet Alex", "2026-12-19T15:00", "2026-12-19T16:00")])), /was added/);
  assert.ok(asTyped(listTodos(w).find((todo) => todo.id === other.id)!));
});

test("a line's todo changed by hand while its words were read keeps the change, and the event adds no other", () => {
  const w = world();
  const landed = addTodo(w, { title: WORDS, said: WORDS, due: "2026-12-18" }).todo;
  // Moved to another day by hand: its words are still as typed.
  updateTodo(w, { id: landed.id }, { due: "2026-12-21" });
  assert.ok(asTyped(listTodos(w)[0]));
  assert.match(String(proposedBy(w, landed.id, [event("Brunch", "2026-12-19T09:00", "2026-12-19T13:00")])), /changed by the user/);
  assert.deepEqual(listTodos(w).map((todo) => [todo.id, todo.title, todo.due, todo.at ?? null]), [[landed.id, WORDS, "2026-12-21", null]]);
});

const DINNER = "Dinner with Leo the evening after next";
const dinner = event("Dinner with Leo", "2026-12-20T18:30", "2026-12-20T20:00");
const landedDinner = (w: World) => addTodo(w, { title: DINNER, said: DINNER, due: "2026-12-18" }).todo;
const shown = (w: World) => listTodos(w).map((todo) => [todo.title, todo.due, todo.at ?? null, todo.area ?? null]);

test("what the run itself changed on the line's todo is kept, and its title, day and hour still follow the event", () => {
  const w = world();
  const landed = landedDinner(w);
  const said = asRun(w, landed.id, (own) => {
    // As the instructions tell it: the area alone, in the same step as proposing.
    assert.match(own(() => call(w, "todo_update", { id: landed.id, area: "people" })), /^Updated/);
    assert.match(own(() => call(w, "todo_update", { id: landed.id, waitingOn: "Leo" })), /^Updated/);
    return own(() => propose(w, [dinner]));
  });
  assert.match(String(said), /now this event's/);
  assert.deepEqual(shown(w), [["Dinner with Leo", "2026-12-20", "18:30", "people"]]);
  const [todo] = listTodos(w);
  assert.deepEqual([todo.id, todo.said, todo.waitingOn], [landed.id, DINNER, "Leo"]);
});

test("a change by the user while the run works keeps the line's todo, whether the run changed it before or after", () => {
  const byUser = (w: World, id: string) => invokeOp(w, [todoModule], { op: "todo.update", requestId: `user-${id}`.slice(0, 40), input: { id, patch: { due: "2026-12-21" } } });
  for (const order of ["before", "after"]) {
    const w = world();
    const landed = landedDinner(w);
    const said = asRun(w, landed.id, (own) => {
      const area = () => own(() => call(w, "todo_update", { id: landed.id, area: "people" }));
      if (order === "before") area();
      byUser(w, landed.id);
      // The log's last word is the run's own then: the user's day is there all the same.
      if (order === "after") area();
      return own(() => propose(w, [dinner]));
    });
    assert.match(String(said), /stays as/, order);
    assert.deepEqual(shown(w), [[DINNER, "2026-12-21", null, "people"]], order);
  }
});

test("a change by another run, or by nobody the log can name, keeps the line's todo", () => {
  const w = world();
  const landed = landedDinner(w);
  // The other run is Zirma too: the same actor, so only the run tells them apart.
  asRun(w, null, (own) => own(() => call(w, "todo_update", { id: landed.id, area: "people" })));
  assert.match(String(proposedBy(w, landed.id, [dinner])), /stays as/);
  assert.deepEqual(shown(w), [[DINNER, "2026-12-18", null, "people"]]);

  const w2 = world();
  const second = landedDinner(w2);
  updateTodo(w2, { id: second.id }, { area: "people" });
  assert.match(String(proposedBy(w2, second.id, [dinner])), /stays as/);
  assert.deepEqual(shown(w2), [[DINNER, "2026-12-18", null, "people"]]);
});

test("a run takes back the todo its message was put down as though it set its area first, not once the user changed it", () => {
  const w = world();
  const landed = landedDinner(w);
  const back = asRun(w, landed.id, (own) => {
    own(() => call(w, "todo_update", { id: landed.id, area: "people" }));
    return own(() => call(w, "todo_take_back", { id: landed.id }));
  });
  assert.match(back, /^Taken back/);
  assert.equal(listTodos(w).length, 0);

  const kept = landedDinner(w);
  asRun(w, kept.id, (own) => {
    updateTodo(w, { id: kept.id }, { due: "2026-12-21" });
    own(() => call(w, "todo_update", { id: kept.id, area: "people" }));
    assert.match(own(() => call(w, "todo_take_back", { id: kept.id })), /not a todo just put down as typed.*todo_delete/);
  });
  assert.deepEqual(shown(w), [[DINNER, "2026-12-21", null, "people"]]);
});

const ANNIVERSARY = "The 26th and 27th are the class reunion";
const whole = (title: string, date: string, endDate: string, extra: { repeat?: { every: string } } = {}): Step => ({ op: "calendar.add", input: { title, when: { date, endDate }, ...extra }, preview: title });
/** The todos as rows: what, its first day, its last, its hour. */
const rows = (w: World) => listTodos(w).map((todo) => [todo.title, todo.startDate ?? null, todo.due ?? null, todo.at ?? null]);

test("a line that is only events the calendar makes todos of does not stay on the day it was typed", () => {
  // A whole-day event, which the calendar turns into a todo by itself: the line's todo is the event's.
  const w = world();
  const typed = addTodo(w, { title: ANNIVERSARY, said: ANNIVERSARY, due: "2026-12-18" }).todo;
  assert.match(String(proposedBy(w, typed.id, [whole("Class reunion", "2026-12-26", "2026-12-27")])), /now this event's/);
  assert.deepEqual(rows(w), [["Class reunion", "2026-12-26", "2026-12-27", null]]);
  // Accepted and read back from the calendar: that todo is its todo, not one beside it.
  const days: SourceEvent = { id: "c:1", account: "me@example.com", calendar: "Personal", title: "Class reunion", allDay: true, startDate: "2026-12-26", endDate: "2026-12-27" };
  const mirror = (events: SourceEvent[]) => mirrorCalendar(w, events, { today: "2026-12-18", healthy: new Set(["me@example.com"]), mode: "allday" });
  assert.deepEqual(mirror([days]), { added: 0, updated: 1, removed: 0 });
  assert.deepEqual(mirror([days]), { added: 0, updated: 0, removed: 0 });
  assert.deepEqual(listTodos(w).map((todo) => [todo.id, todo.source?.kind]), [[typed.id, "calendar"]]);
  // It follows its event from there, and leaves with it.
  mirror([{ ...days, endDate: "2026-12-28" }]);
  assert.deepEqual(rows(w), [["Class reunion", "2026-12-26", "2026-12-28", null]]);
  assert.equal(mirror([]).removed, 1);

  // Every event becomes a todo, by the user's setting; one that repeats stands for its first time.
  for (const [step, row] of [[dinner, ["Dinner with Leo", null, "2026-12-20", "18:30"]], [whole("Class reunion", "2026-12-26", "2026-12-26", { repeat: { every: "year" } }), ["Class reunion", null, "2026-12-26", null]]] as const) {
    const all = world();
    setTodoSettings(all, { fromCalendar: "all" });
    const landed = landedDinner(all);
    assert.match(String(proposedBy(all, landed.id, [step])), /now this event's/);
    assert.deepEqual(rows(all), [row]);
    // A run that answered no typed line still leaves it all to the calendar.
    assert.equal(proposedBy(all, null, [event("Visa interview", "2026-12-22T10:00", "2026-12-22T11:00")]), undefined);
    assert.equal(listTodos(all).length, 1);
  }
});

test("days and a dinner on one of them: the line's todo is the dinner's, and the days are left to the calendar", () => {
  const w = world();
  const typed = addTodo(w, { title: ANNIVERSARY, said: ANNIVERSARY, due: "2026-12-18" }).todo;
  proposedBy(w, typed.id, [whole("Class reunion", "2026-12-20", "2026-12-21"), dinner]);
  assert.deepEqual(rows(w), [["Dinner with Leo", null, "2026-12-20", "18:30"]]);
});
