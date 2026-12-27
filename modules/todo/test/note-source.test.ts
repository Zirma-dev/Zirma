/** To-dos from notes (docs/research/notes-editor.md 3.5, test 8): put on the list one at a time by the user, never
 * twice, and following their page when it moves. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_MIGRATIONS, openWorld, withCoreContext, type World } from "@zirma/core";
import { addFromNote, deleteTodo, listTodos, moveNoteSources, noteTodos, setNoteTodoDone, todoModule } from "../src/index.ts";

const world = (): World => openWorld(":memory:", [...CORE_MIGRATIONS, ...todoModule.migrations]);
const ref = (page: string, key = "0123456789abcdef", nth = 0) => `note:lib1:${page}#${key}:${nth}`;

test("a to-do from a note is on the list once, however often it is put there", () => {
  const w = world();
  withCoreContext({ actor: "user" }, () => {
    const first = addFromNote(w, { title: "Send the licence comparison by Friday", source: { kind: "note", ref: ref("Weekly meeting"), label: "Weekly meeting" } });
    const again = addFromNote(w, { title: "Send the licence comparison by Friday", source: { kind: "note", ref: ref("Weekly meeting"), label: "Weekly meeting" } });
    assert.equal(first.existing, false);
    assert.equal(again.existing, true);
    assert.equal(again.todo.id, first.todo.id);
    assert.deepEqual(first.todo.source, { kind: "note", ref: ref("Weekly meeting"), label: "Weekly meeting" });
    // The second "call the client" on the same page is another to-do.
    const second = addFromNote(w, { title: "Send the licence comparison by Friday", source: { kind: "note", ref: ref("Weekly meeting", "0123456789abcdef", 1), label: "Weekly meeting" } });
    assert.notEqual(second.todo.id, first.todo.id);
    assert.equal(listTodos(w).length, 2);
    // Removed from the list, it comes back when the user asks again.
    deleteTodo(w, { id: first.todo.id });
    const back = addFromNote(w, { title: "Send the licence comparison by Friday", source: { kind: "note", ref: ref("Weekly meeting"), label: "Weekly meeting" } });
    assert.equal(back.existing, false);
    assert.equal(listTodos(w).length, 2);
    assert.throws(() => addFromNote(w, { title: "x", source: { kind: "note", ref: "calendar:a:b", label: "x" } }), /note/);
  });
});

test("when a note moves, its to-dos and those of the pages under it follow", () => {
  const w = world();
  withCoreContext({ actor: "user" }, () => {
    const own = addFromNote(w, { title: "a", source: { kind: "note", ref: ref("Old name"), label: "Old name" } }).todo;
    const under = addFromNote(w, { title: "b", source: { kind: "note", ref: ref("Old name/Subpage"), label: "Subpage" } }).todo;
    const other = addFromNote(w, { title: "c", source: { kind: "note", ref: ref("Old names"), label: "Old names" } }).todo;
    assert.equal(moveNoteSources(w, { from: "Old name", to: "Folder/New name", under: true }), 2);
    const byId = new Map(listTodos(w).map((todo) => [todo.id, todo]));
    assert.deepEqual(byId.get(own.id)!.source, { kind: "note", ref: ref("Folder/New name"), label: "New name" });
    assert.deepEqual(byId.get(under.id)!.source, { kind: "note", ref: ref("Folder/New name/Subpage"), label: "Subpage" });
    assert.equal(byId.get(other.id)!.source!.ref, ref("Old names"), "a page whose name only starts the same stays");
    // Asking again under the new path finds the same todo.
    assert.equal(addFromNote(w, { title: "a", source: { kind: "note", ref: ref("Folder/New name"), label: "New name" } }).todo.id, own.id);
    // The same move again changes nothing.
    assert.equal(moveNoteSources(w, { from: "Old name", to: "Folder/New name", under: true }), 0);
  });
});

test("when only the page is known to have moved, the to-dos of the pages under it stay", () => {
  const w = world();
  withCoreContext({ actor: "user" }, () => {
    const own = addFromNote(w, { title: "a", source: { kind: "note", ref: ref("Old name"), label: "Old name" } }).todo;
    const under = addFromNote(w, { title: "b", source: { kind: "note", ref: ref("Old name/Subpage"), label: "Subpage" } }).todo;
    // A file seen moved in the folder: the pages under it are matched one by one, as they are seen.
    assert.equal(moveNoteSources(w, { from: "Old name", to: "New name", under: false }), 1);
    const byId = new Map(listTodos(w).map((todo) => [todo.id, todo]));
    assert.equal(byId.get(own.id)!.source!.ref, ref("New name"));
    assert.equal(byId.get(under.id)!.source!.ref, ref("Old name/Subpage"));
  });
});

test("ticked or unticked in its note, a to-do on the list finishes or reopens; others are left alone", () => {
  const w = world();
  withCoreContext({ actor: "user" }, () => {
    const todo = addFromNote(w, { title: "a", source: { kind: "note", ref: ref("Weekly meeting"), label: "Weekly meeting" } }).todo;
    assert.equal(setNoteTodoDone(w, ref("Weekly meeting"), true), true);
    assert.equal(listTodos(w, { includeDone: true }).find((one) => one.id === todo.id)!.done, true);
    assert.equal(setNoteTodoDone(w, ref("Weekly meeting"), true), false, "already done");
    assert.equal(setNoteTodoDone(w, ref("Weekly meeting"), false), true);
    assert.equal(listTodos(w).find((one) => one.id === todo.id)!.done, false);
    assert.equal(setNoteTodoDone(w, ref("Another page"), true), false, "a to-do never put on the list: nothing");
    assert.deepEqual(noteTodos(w).map((one) => [one.ref, one.done]), [[ref("Weekly meeting"), false]]);
  });
});
