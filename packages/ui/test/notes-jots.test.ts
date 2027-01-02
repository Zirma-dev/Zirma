import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { NotePage, NotesSnapshot } from "@zirma/module-notes/types";
import { setLocale } from "@zirma/words/dict";
import type { NotesAddresses } from "../src/pages/note/addresses.ts";
import { dayName, daysBeside, isDayPage, isUnmade, jotsName, lastWords, runTogether, savePage, unmadeDay } from "../src/pages/note/jots.ts";

afterEach(() => setLocale("en"));

const page = (id: string, extra: Partial<NotePage> = {}): NotePage => ({
  id, title: id.split("/").pop()!, parent: id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null, zirma: false, file: true, icon: null, first: "", mtime: 1, created: 1, ...extra,
});
const snapshot = (jots: string | null) => ({ library: { id: "lib", root: "/notes", error: null }, pages: [], jots: { page: jots, under: jots ?? "Jots", home: true } }) as unknown as NotesSnapshot;

test("the jots go by their name in the user's language until they are given another", () => {
  setLocale("zh");
  assert.notEqual(jotsName("Jots"), "Jots");
  assert.equal(jotsName("Life/Jots"), jotsName("Jots"));
  assert.equal(jotsName("Diary"), "Diary");
  setLocale("en");
  assert.equal(jotsName("Jots"), "Jots");
});

test("a day is called by its date, with the year only when it is not this one", () => {
  setLocale("en");
  assert.equal(dayName("2026-12-03", "2026-12-30"), "December 3");
  assert.equal(dayName("2025-12-31", "2026-01-01"), "December 31, 2025");
});

test("beside a day are the days written in, the others stepped over", () => {
  const pages = [page("Jots/2026-12-30"), page("Jots/2026-12-21"), page("Jots/2026-12-28"), page("Jots/Recipes"), page("Other/2026-12-29"), page("Jots/2026-12-27", { file: false })];
  assert.deepEqual(daysBeside(pages, "Jots", "2026-12-28"), { previous: "2026-12-21", next: "2026-12-30" });
  assert.deepEqual(daysBeside(pages, "Jots", "2026-12-30"), { previous: "2026-12-28", next: null });
  // One not written yet has them too.
  assert.deepEqual(daysBeside(pages, "Jots", "2026-12-25"), { previous: "2026-12-21", next: "2026-12-28" });
  assert.deepEqual(pages.filter((one) => isDayPage("Jots", one)).length, 3);
});

test("a day's words run together, block after block", () => {
  assert.equal(runTogether("Split the mint.\n\n  Three pots\n"), "Split the mint.\u2002Three pots");
  assert.equal(runTogether("\n"), "");
});

test("the last words of a day are its last paragraphs, without what is only a file", () => {
  assert.deepEqual(lastWords("# Run\n\nFive kilometres, **the knee** held.\n\n![[track.png]]\n\n- [ ] new [[Shoes|soles]]\n"), ["Run", "Five kilometres, the knee held.", "new soles"]);
  assert.deepEqual(lastWords("1\n\n2\n\n3\n\n4\n\n5\n\n6\n\n7\n"), ["3", "4", "5", "6", "7"]);
  assert.deepEqual([lastWords(""), lastWords("![[bike.png]]\n")], [[], []]);
});

test("a day with no page opens as a blank sheet, and only its first words go to the jots", async () => {
  assert.equal(unmadeDay(snapshot("Jots"), 7, "Jots/Recipes"), null);
  assert.equal(unmadeDay(snapshot("Jots"), 7, "Diary/2026-12-30"), null);
  assert.equal(unmadeDay(snapshot(null), 7, "Jots/2026-12-30")!.parent, "Jots", "the first day of all, its page above not there either");
  assert.equal(unmadeDay(undefined, 7, "Jots/2026-12-30"), null);
  const day = unmadeDay(snapshot("Life/Jots"), 7, "Life/Jots/2026-12-30")!;
  assert.deepEqual([day.title, day.parent, day.text, day.fp, day.seen, day.library], ["2026-12-30", "Life/Jots", "", null, 7, "lib"]);

  const asked: unknown[] = [];
  const notes: Pick<NotesAddresses, "save" | "day"> = {
    save: async (body) => { asked.push(["save", body.base]); return { ok: true, fp: "f2" }; },
    day: async (body) => { asked.push(["day", body]); return { ok: true, fp: "f1", day: { text: body.text, made: true } }; },
  };
  const words = { library: "lib", id: day.id, seen: 7, text: "Rain.\n" };
  await savePage(notes, day)({ ...words, base: null });
  await savePage(notes, day)({ ...words, base: "f1" });
  // A folder with no page of its own is no day: its first words are an ordinary save, whenever it was made.
  await savePage(notes, { ...day, created: 0 })({ ...words, base: null });
  assert.deepEqual(asked, [["day", { library: "lib", date: "2026-12-30", text: "Rain.\n" }], ["save", "f1"], ["save", null]]);
  assert.ok(isUnmade(day) && !isUnmade({ created: 0 }));
});
