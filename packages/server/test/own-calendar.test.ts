/** The calendar Zirma keeps itself, with what follows it on the home node: the todo list and the reminders
 * (docs/design/own-calendar.md §7). */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listNotices, updateSettings } from "@zirma/core";
import { calendarForTodos, calendarModule, listEvents } from "@zirma/module-calendar";
import type { CalendarWritten } from "@zirma/module-calendar/types";
import { invokeOp } from "@zirma/module-kit";
import { calendarTodoBridge, listTodos, todoModule } from "@zirma/module-todo";
import { openHome } from "../src/index.ts";
import { hostModules } from "../src/module-host.ts";
import { remindNow } from "../src/reminders.ts";

const modules = [todoModule, calendarModule];
const at = (day: string, from: string, to: string) => ({ start: new Date(`${day}T${from}`).toISOString(), end: new Date(`${day}T${to}`).toISOString() });

test("a class kept here is one todo that follows it: another day, a week off, deleted, and undone", async (t) => {
  // 2027-01-18 is a Monday.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: new Date(2027, 0, 18, 8, 0) });
  const home = openHome({ dataDir: mkdtempSync(join(tmpdir(), "zirma-own-calendar-")), engine: { submit: async () => ({ reply: "done" }) }, modules, log: () => {} });
  const { world } = home;
  const stop = hostModules(home, [calendarTodoBridge(calendarForTodos)]);
  t.after(() => { stop(); home.close(); });
  let requests = 0;
  const ask = (op: string, input: Record<string, unknown>) => invokeOp(world, modules, { op, requestId: `r${requests++}`, input }).result as CalendarWritten;
  const on = (day: string) => listEvents(world, day, day)[0];
  /** After the bridge has looked. */
  const todos = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(400);
    return listTodos(world).map((todo) => [todo.id, todo.title, todo.due, todo.at]);
  };
  t.mock.timers.tick(3_000);
  ask("todo.sources", { fromCalendar: "all" });
  ask("calendar.add", { account: "zirma", calendarId: "zirma", calendar: "Zirma", title: "Algebra", eventId: "algebra0", when: at("2027-01-20", "10:00", "11:30"), repeat: { every: "week" } });
  const [first, ...others] = await todos();
  assert.deepEqual([first.slice(1), others], [["Algebra", "2027-01-20", "10:00"], []]);
  const [id] = first;

  const moved = ask("calendar.edit", { account: "zirma", id: on("2027-01-20").id, when: at("2027-01-21", "14:00", "15:30"), from: "onwards" });
  assert.deepEqual(await todos(), [[id, "Algebra", "2027-01-21", "14:00"]]);
  const off = ask("calendar.delete", { account: "zirma", id: on("2027-01-21").id, from: "this" });
  assert.deepEqual(await todos(), [[id, "Algebra", "2027-01-28", "14:00"]], "the week after is next");
  const gone = ask("calendar.delete", { account: "zirma", id: on("2027-01-28").id, from: "onwards" });
  assert.deepEqual(await todos(), []);
  ask("calendar.undo", { change: gone.undo });
  assert.deepEqual(await todos(), [[id, "Algebra", "2027-01-28", "14:00"]], "the same todo");
  ask("calendar.undo", { change: off.undo });
  ask("calendar.undo", { change: moved.undo });
  assert.deepEqual(await todos(), [first]);
});

test("an event kept here is told of before it starts, and one that was cancelled is not", (t) => {
  const now = new Date(2027, 0, 20, 9, 55).getTime();
  t.mock.timers.enable({ apis: ["Date"], now });
  const home = openHome({ dataDir: mkdtempSync(join(tmpdir(), "zirma-own-calendar-")), engine: { submit: async () => ({ reply: "done" }) }, modules, log: () => {} });
  const { world } = home;
  t.after(() => home.close());
  updateSettings(world, { reminders: { events: { on: true } } });
  let requests = 0;
  const ask = (op: string, input: Record<string, unknown>) => invokeOp(world, modules, { op, requestId: `r${requests++}`, input });
  for (const [title, eventId] of [["Algebra", "algebra0"], ["Drama", "drama000"]]) {
    ask("calendar.add", { account: "zirma", calendarId: "zirma", calendar: "Zirma", title, eventId, when: at("2027-01-20", "10:00", "11:30"), repeat: { every: "week" } });
  }
  ask("calendar.delete", { account: "zirma", id: "zirma:drama000_2027-01-20", from: "this" });
  assert.equal(remindNow(world, modules, now).told, 1);
  const [notice] = listNotices(world, { now });
  assert.deepEqual((notice.payload.items as Array<{ title: string }>).map((item) => item.title), ["Algebra"]);
});
