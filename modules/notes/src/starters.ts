/** The ways to start a page that the notes offer (docs/design/notes-agent.md §3.3b): on an empty page, and above the
 * input once something is put in it, a few short phrases ("Write it up as notes", "Explain it to me"…). A click puts the phrase in the
 * input; something sent on an empty page with nothing said, the first one is meant.
 *
 * They are the user's: a sample to start from, theirs to change, delete or add to, and to set back (ARCHITECTURE §9.1).
 * Kept in the one row of `note_rules`, beside the old words on tidying and explaining (guide.ts). */
import { recordDomainEvent, Refused, type Migration, type World } from "@zirma/module-kit";
import type { Locale } from "./kept-format.ts";

export const STARTERS_MIGRATIONS: Migration[] = [{
  id: "note:17",
  sql: "ALTER TABLE note_rules ADD COLUMN starters TEXT;",
}];

/** At most this many, each at most this long: they are buttons. */
export const STARTERS_MAX = 8;
export const STARTER_CHARS = 40;

export const STARTERS_SAMPLE: Record<Locale, readonly string[]> = {
  zh: ["记成笔记", "讲给我听", "只要要点", "做成对照表"],
  en: ["Keep as a note", "Explain it to me", "Just the key points", "Make a comparison table"],
};

export interface Starters { list: string[]; sample: string[]; custom: boolean }

/** The phrases as the user has them, or the sample. */
export function starters(world: World, locale: Locale): Starters {
  const said = world.db.prepare("SELECT starters FROM note_rules WHERE one = 1").get()?.starters as string | null | undefined;
  const sample = [...STARTERS_SAMPLE[locale]];
  const list = said ? (JSON.parse(said) as string[]) : null;
  return list ? { list, sample, custom: true } : { list: sample, sample, custom: false };
}

/** Compare with the list the device actually edited. A rename can follow a different rename
 * if the original line is still in place. A removal, reset or ambiguous match needs a fresh look. */
export function changeStarters(world: World, list: string[] | null, expected: Pick<Starters, "list" | "custom"> | undefined, locale: Locale): void {
  const current = starters(world, locale);
  if (expected && current.custom === expected.custom && JSON.stringify(current.list) === JSON.stringify(expected.list)) {
    setStarters(world, list, locale);
    return;
  }
  if (expected && current.custom && list && list.length === expected.list.length && current.list.length === list.length) {
    const changed = list.flatMap((line, index) => line === expected.list[index] ? [] : [index]);
    const index = changed[0];
    if (changed.length === 1 && current.list[index] === expected.list[index]) {
      const text = cleanStarter(list[index]);
      if (text && !current.list.includes(text)) {
        setStarters(world, current.list.with(index, text), locale);
        return;
      }
    }
  }
  throw new Refused("changed", "The ways to start a page changed elsewhere");
}

const cleanStarter = (one: string) => one.replace(/\s+/g, " ").trim().slice(0, STARTER_CHARS);

/** The user's phrases (one a line; empty ones dropped, the same one once), or null to go back to the sample. An empty
 * list is kept as theirs: no phrases at all. */
export function setStarters(world: World, list: readonly string[] | null, locale: Locale): Starters {
  const clean = list === null ? null : [...new Set(list.map(cleanStarter).filter(Boolean))].slice(0, STARTERS_MAX);
  world.tx((db) => {
    const value = clean === null ? null : JSON.stringify(clean);
    const at = new Date().toISOString();
    if (db.prepare("SELECT 1 FROM note_rules WHERE one = 1").get()) db.prepare("UPDATE note_rules SET starters = ?, at = ? WHERE one = 1").run(value, at);
    // The row holds the tidying rules too: a row made for the phrases alone keeps theirs as not set (empty).
    else if (value !== null) db.prepare("INSERT INTO note_rules (one, tidy, starters, at) VALUES (1, '', ?, ?)").run(value, at);
    recordDomainEvent(world, { kind: "note.starters_set", subject: "note:library", payload: { custom: clean !== null } });
  });
  return starters(world, locale);
}
