/** What goes from the calendar with a disconnected account: its copy, and what Zirma put in its own calendar after
 * reading it (src/index.ts, src/own.ts). */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { CORE_MIGRATIONS, listEvents as coreEvents, openWorld, type Work, type World } from "@zirma/core";
import { invokeOp } from "@zirma/module-kit";
import { calendarModule, listEvents, syncCalendar } from "../src/index.ts";

const ME = "me@example.com";
function world(t: TestContext): World {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2027, 0, 18, 8, 0).getTime() });
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...calendarModule.migrations]);
  t.after(() => w.close());
  return w;
}
const titles = (w: World) => listEvents(w, "0000-01-01", "9999-12-31").map((event) => event.title);
const words = (w: World) => JSON.stringify([...["calendar_events", "calendar_sources", "calendar_colours", "calendar_own"].map((table) => w.db.prepare(`SELECT * FROM ${table}`).all()), coreEvents(w, { limit: 500 }).events]);
let asked = 0;
const ask = (w: World, op: string, input: Record<string, unknown>) => invokeOp(w, [calendarModule], { op, requestId: `forget-${asked++}`, input }).result;
const add = (w: World, eventId: string, title: string, more: Record<string, unknown> = {}) =>
  ask(w, "calendar.add", { account: "zirma", calendarId: "zirma", calendar: "Zirma", title, eventId, when: { start: new Date("2027-01-19T10:00").toISOString(), end: new Date("2027-01-19T11:00").toISOString() }, ...more });

test("an account's copy goes at once, with its calendars and their colours; Zirma's own stays", async (t) => {
  const w = world(t);
  const google = {
    accounts: () => [{ email: ME, capabilities: ["calRead"] }],
    session: async () => ({
      get: async (url: string) => (/calendarList/.test(url)
        ? { items: [{ id: ME, summary: "SECRET calendar", selected: true }] }
        : { items: [{ id: "e1", status: "confirmed", summary: "SECRET lunch", start: { dateTime: new Date("2027-01-19T12:00").toISOString() }, end: { dateTime: new Date("2027-01-19T13:00").toISOString() } }] }),
      send: async () => { throw new Error("nothing is sent"); },
    }),
  };
  add(w, "event001", "Mine");
  await syncCalendar(w, { google } as never);
  assert.deepEqual(titles(w).sort(), ["Mine", "SECRET lunch"]);
  calendarModule.forget!.account!(w, ME);
  assert.deepEqual(titles(w), ["Mine"]);
  assert.doesNotMatch(words(w), /SECRET/);
  const { length } = coreEvents(w, { limit: 500 }).events;
  calendarModule.forget!.account!(w, ME);
  assert.equal(coreEvents(w, { limit: 500 }).events.length, length, "again changes nothing");
});

test("an event put in Zirma's own calendar then is listed while it is as it was put, and goes whole unless it is kept", (t) => {
  const w = world(t);
  add(w, "event001", "SECRET class", { repeat: { every: "week", on: ["TU"], until: "2027-02-16" } });
  add(w, "event002", "Changed since");
  const work: Work = { runs: [], proposals: [], events: coreEvents(w, { limit: 500 }).events };
  ask(w, "calendar.edit", { account: "zirma", id: listEvents(w, "0000-01-01", "9999-12-31").find((event) => event.title === "Changed since")!.id, title: "Mine now" });
  const { wrote, take } = calendarModule.forget!;
  assert.deepEqual(wrote!(w, work), [{ ref: "calendar:zirma:zirma:event001", title: "SECRET class" }]);
  take!(w, work, new Set(["calendar:zirma:zirma:event001"]));
  assert.deepEqual([titles(w), wrote!(w, work)], [["Mine now"], []]);
  assert.doesNotMatch(words(w), /SECRET/);
});
