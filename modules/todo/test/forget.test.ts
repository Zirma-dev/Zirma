/** What goes from the todo list with a disconnected account (src/forget.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_MIGRATIONS, listEvents, openWorld, type Work } from "@zirma/core";
import { acceptTodo, addTodo, completeTodo, listTodos, mirrorCalendar, suggestTodo, todoModule, updateTodo, type SourceEvent } from "../src/index.ts";

const ME = "me@example.com", OTHER = "other@example.com";
const event = (id: string, title: string, account = ME): SourceEvent => ({ id, account, calendar: "Personal", title, allDay: true, startDate: "2026-11-21", endDate: "2026-11-21" });
const world = () => openWorld(":memory:", [...CORE_MIGRATIONS, ...todoModule.migrations]);
type W = ReturnType<typeof world>;
const all = (w: W) => listTodos(w, { includeDone: true, includeArchived: true });
const kept = (w: W) => all(w).map((todo) => [todo.title, todo.source?.ref]);
const rows = (w: W) => JSON.stringify([w.db.prepare("SELECT * FROM todo_items").all(), w.db.prepare("SELECT * FROM todo_sources").all(), listEvents(w, { limit: 500 }).events]);

test("todos made of its calendar go, done ones too; one the user named, or kept from a mail, is theirs without a word of where it came from", () => {
  const w = world();
  mirrorCalendar(w, [event("a", "SECRET one"), event("b", "SECRET two"), event("c", "SECRET three"), event("d", "Theirs", OTHER)], { today: "2026-11-19", healthy: new Set([ME, OTHER]), mode: "allday" });
  const by = (title: string) => ({ id: all(w).find((todo) => todo.title === title)!.id });
  completeTodo(w, by("SECRET two"));
  updateTodo(w, by("SECRET three"), { title: "Bring the passport" });
  const mail = (id: string, title: string, label = "SECRET subject") => suggestTodo(w, { title, source: { kind: "mail", ref: `mail:${id}`, label } });
  const wanted = mail(`${ME}:m1`, "Sign the lease");
  acceptTodo(w, { id: (wanted as { id: string }).id });
  mail(`${ME}:m2`, "SECRET suggestion");
  mail(`${OTHER}:m3`, "From the other one", "Theirs");
  addTodo(w, { title: "My own" });

  todoModule.forget!.account!(w, ME);
  assert.deepEqual(kept(w).sort(), [["Bring the passport", undefined], ["From the other one", `mail:${OTHER}:m3`], ["My own", undefined], ["Sign the lease", undefined], ["Theirs", `calendar:${OTHER}:d`]].sort());
  assert.doesNotMatch(rows(w), /SECRET/);
  const { seq } = listEvents(w, { limit: 500 }).events.at(-1)!;
  todoModule.forget!.account!(w, ME);
  assert.equal(listEvents(w, { limit: 500 }).events.at(-1)!.seq, seq, "again changes nothing");
});

test("what Zirma added after reading it is listed, and goes when the user does not keep it", () => {
  const w = world();
  const [first, second, mine] = ["SECRET call", "Buy paper", "My own"].map((title) => addTodo(w, { title }).todo);
  const added = listEvents(w, { limit: 500 }).events.filter((one) => one.kind === "todo.added");
  const work: Work = { runs: [], proposals: [], events: added.slice(0, 2) };
  const { wrote, take } = todoModule.forget!;
  assert.deepEqual(wrote!(w, work), [{ ref: `todo:${first.id}`, title: "SECRET call" }, { ref: `todo:${second.id}`, title: "Buy paper" }]);
  take!(w, work, new Set([`todo:${first.id}`, `todo:${mine.id}`]));
  assert.deepEqual(kept(w), [["Buy paper", undefined], ["My own", undefined]], "only what is of this work");
  assert.doesNotMatch(rows(w), /SECRET/);
  assert.deepEqual(wrote!(w, work).map((one) => one.title), ["Buy paper"]);
});
