/** The goals module's rules (docs/design/goals.md 4.1): a goal is a folder in the notes; its files are the truth.
 * `goal_goals` is an index of them that can be dropped and built again. */
import { existsSync, readdirSync } from "node:fs";
import { carryTicket, conversationsAbout, eventsAbout, localDate, newId, orElse, proposalsOf, recordDomainEvent, Refused, TICKET_KEY, type Migration, type World } from "@zirma/module-kit";
import { type Library, type NotesPages, safeName } from "@zirma/module-notes";
import { parsePage, setProperty } from "@zirma/module-notes/markdown";
import { stopForArchive } from "./archive.ts";
import { BENCHES_MIGRATIONS, overviewItems, readBenches, saysOf } from "./bench-page.ts";
import { isDate, readGoal, tidiedAt, writeGoal } from "./format.ts";
import { NAMES, OLD_ROOT, pageIds, ROOT, WHY, type Kind } from "./names.ts";
import { GOAL_HUES, readsOf, stateOf, type GoalBench, type GoalDetail, type GoalLine, type GoalLined, type GoalListed, type GoalSettled, type GoalHue, type GoalPages, type GoalSummary } from "./types.ts";

// `goal_steps`, and the columns `parts`, `topics` and `stages`, are from when a goal's plan was read as stages and steps
// to tick off; `goal_templates` is from when a new folder was made from one. Nothing reads them now, and what the user
// put there is left where it is.
export const MIGRATIONS: Migration[] = [{
  id: "goal:1",
  sql: `
CREATE TABLE goal_goals (
  id TEXT PRIMARY KEY NOT NULL,
  folder TEXT NOT NULL,
  name TEXT NOT NULL,
  sentence TEXT NOT NULL,
  deadline TEXT,
  pace INTEGER,
  goal_page TEXT NOT NULL,
  picture_page TEXT,
  route_page TEXT,
  parts INTEGER NOT NULL DEFAULT 0,
  topics INTEGER NOT NULL DEFAULT 0,
  stages TEXT NOT NULL DEFAULT '[]',
  created TEXT
) STRICT;
CREATE TABLE goal_steps (
  goal TEXT NOT NULL,
  step TEXT NOT NULL,
  done_at TEXT NOT NULL,
  PRIMARY KEY (goal, step)
) STRICT;`,
}, {
  // The books of tidying a goal (tidy.ts, docs/design/one-place.md §4.1). `seq`: how far in the log the last
  // tidy that finished had read; `at`, `day`: when it began, and the user's day then; `runs`: how many began that
  // day. `run`, `run_seq`, `run_at`: the one under way. `failed`: when the last one failed. `asked`: the user asked
  // for one. `note_fp`: the note as Zirma last wrote it, to tell whether the user has changed it since. `offered`:
  // what the run under way was given to cite. `noted`: what the last note named as next, and where the user stopped.
  id: "goal:2",
  sql: `
CREATE TABLE goal_tidy (
  goal TEXT PRIMARY KEY NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  at TEXT,
  day TEXT,
  runs INTEGER NOT NULL DEFAULT 0,
  run TEXT,
  run_seq INTEGER,
  run_at TEXT,
  failed TEXT,
  asked TEXT,
  note_fp TEXT,
  offered TEXT,
  noted TEXT
) STRICT;`,
}, {
  // Where each folder stands (worked on, put down, done) and in which colour; and `goal_places`, the order the user has
  // put the folders in. That order is theirs and in no file, so it is kept apart from `goal_goals`, which is built again
  // from the files.
  id: "goal:3",
  sql: `
CREATE TABLE goal_templates (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  list TEXT,
  at TEXT
) STRICT;
ALTER TABLE goal_goals ADD COLUMN state TEXT;
ALTER TABLE goal_goals ADD COLUMN hue TEXT;
CREATE TABLE goal_places (
  id TEXT PRIMARY KEY NOT NULL,
  place INTEGER NOT NULL
) STRICT;`,
}, ...BENCHES_MIGRATIONS, {
  // The shelf's groups in their order, and which automations were stopped when a folder was put away (shelf.ts).
  id: "goal:5",
  sql: `
ALTER TABLE goal_goals ADD COLUMN in_group TEXT;
CREATE TABLE goal_groups (
  name TEXT PRIMARY KEY NOT NULL,
  place INTEGER NOT NULL
) STRICT;
CREATE TABLE goal_stopped (
  goal TEXT NOT NULL,
  automation TEXT NOT NULL,
  PRIMARY KEY (goal, automation)
) STRICT;`,
}, {
  // A tidy's run is a job ticket now (core job-tickets.ts, docs/design/job-runs.md): how it stands is the ticket's, and
  // what it was given is kept by the ticket's id: how far in the log it read (`seq`), when it began (`at`), and what it
  // may cite (`offered`). How far the last tidy that came off had read is its done ticket's, so `goal_tidy` keeps
  // neither that nor a run. Its `failed` is only when looking at the goal went wrong, before there was a run.
  id: "goal:6",
  sql: `
CREATE TABLE goal_tidy_given (
  ticket TEXT PRIMARY KEY NOT NULL ${TICKET_KEY},
  seq INTEGER NOT NULL,
  at TEXT NOT NULL,
  offered TEXT
) STRICT;`,
  apply(db) {
    const given = db.prepare("INSERT INTO goal_tidy_given (ticket, seq, at, offered) VALUES (?, ?, ?, ?)");
    for (const row of db.prepare("SELECT goal, seq, at, run, run_seq, run_at, offered FROM goal_tidy").all()) {
      const job = { module: "goal", job: "tidy", subject: row.goal as string, completes: true };
      if (row.at) given.run(carryTicket(db, { ...job, run: null, was: "done", at: row.at as string }), row.seq as number, row.at as string, null);
      if (row.run) given.run(carryTicket(db, { ...job, run: row.run as string, was: "open", at: row.run_at as string }), row.run_seq as number, row.run_at as string, row.offered as string | null);
    }
    for (const column of ["seq", "at", "run", "run_seq", "run_at", "offered"]) db.exec(`ALTER TABLE goal_tidy DROP COLUMN ${column}`);
  },
}, {
  // The overview is one more page the index knows. `goal_old_names`: the goals there were when the names on disk changed
  // (names.ts). One leaves when it has had its turn (old-names.ts), so a page the user calls by an old name later on is
  // left alone.
  id: "goal:7",
  sql: `
ALTER TABLE goal_goals ADD COLUMN overview_page TEXT;
CREATE TABLE goal_old_names (goal TEXT PRIMARY KEY NOT NULL) STRICT;
INSERT INTO goal_old_names (goal) SELECT id FROM goal_goals;`,
}, {
  // A path is meaningful only in the library that was scanned. Older indexes are bound on the first scan.
  id: "goal:8",
  sql: "ALTER TABLE goal_goals ADD COLUMN library TEXT;",
}, {
  // How far the log was when an automation was stopped with its folder (archive.ts); null for one stopped before this.
  id: "goal:9",
  sql: "ALTER TABLE goal_stopped ADD COLUMN seq INTEGER;",
}];

/** The language the user reads Zirma in: what a model writes for them, and what a list or a run is called. */
export type Lang = "zh" | "en";

/** A page made for the user to write in: the day it was made, and no words yet. */
const emptyPage = () => `---\ncreated: ${localDate()}\n---\n`;

const isHue = (value: unknown): value is GoalHue => (GOAL_HUES as readonly unknown[]).includes(value);
/** The colour a goal has while its file names none: one that stays with it (by its id), so the shelf does not change
 * colours when a folder is added or taken away. */
function hueOf(id: string): GoalHue {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.codePointAt(0)!) % 9973;
  return GOAL_HUES[sum % GOAL_HUES.length];
}

/** One of a goal's pages: the one the index knows as that while it is there, else the one with a name of its kind. (Zirma's
 * note is told by what it says: `noteIn`.) */
export function findPage(library: Library, pages: { folder: string } & Partial<Record<Kind, string | null>>, kind: Exclude<Kind, "now">): { id: string; text: string; fp: string } | null {
  const known = pages[kind];
  for (const id of [...(known ? [known] : []), ...pageIds(pages.folder, kind)]) {
    const read = library.read(id);
    if (read) return { id, text: read.text, fp: read.fp };
  }
  return null;
}

/** The note Zirma keeps of a goal (tidy.ts): of the pages with a name of its kind, the one that says when it was tidied.
 * Another is a page of the user's own, whatever it is called. */
export function noteIn(library: Library, folder: string): { id: string; text: string; fp: string } | null {
  for (const id of pageIds(folder, "now")) {
    const read = library.read(id);
    if (read && tidiedAt(read.text)) return { id, text: read.text, fp: read.fp };
  }
  return null;
}

/** Where that note is, or would be made. Null while a page of the user's own has its name: that is never written over. */
export function notePlace(library: Library, folder: string): string | null {
  const place = `${folder}/${NAMES.now}`;
  return noteIn(library, folder)?.id ?? (existsSync(library.file(place)) ? null : place);
}

/** The two pages a goal's main thread may settle (docs/design/desk.md v0.7 §4.1), each only if the user wants it: the
 * big picture (what it is, why) and the method (how, in stages; the route's page). */
export const THREAD_PAGES = ["picture", "route"] as const;
export type ThreadPage = (typeof THREAD_PAGES)[number];
/** The step a draft of one of the two pages runs once the user agrees (thread.ts). */
export const WRITE_OP = "goal.write";
/** The step of a list of to-dos agreed there (next.ts): one of them, on the todo list and on the goal. */
export const NEXT_OP = "goal.next_add";
/** The step of another line for the top of the overview, agreed there (purpose.ts). */
export const LINE_OP = "goal.line";

/** A short fingerprint of some words, for the key of a proposal: the same one is not made twice. */
export function hashOf(text: string): string {
  let hash = 5381;
  for (let at = 0; at < text.length; at++) hash = ((hash << 5) + hash + text.charCodeAt(at)) | 0;
  return (hash >>> 0).toString(36);
}

/** A page's own words: what is left without its properties and its title. Empty for a page as a new folder has it. */
export function pageWords(text: string): string {
  const page = parsePage(text);
  const body = page.front ? page.body.slice(page.front.end) : page.body;
  return body.replace(/^\s*#\s+[^\n]*\n/, "").trim();
}

/** The goals of the library open now, by id: a conversation begun in any other is not about a page here, though the page
 * it was about has the path of one (`conversationsAbout`). The ids are in the goals' own files, so the same folder
 * moved elsewhere keeps its conversations. */
export const goalsHere = (world: World): string[] => world.db.prepare("SELECT id FROM goal_goals").all().map((row) => row.id as string);

/** The goal's main thread (docs/design/desk.md v0.7 §4, §10.1): the one conversation about the whole goal, begun on its
 * page of its own or from the overview and come back to there. It stays the same one (the user, 2026-12-31): asked from
 * either, and only from there, a question has the goal's overview page open (core refs.ts) and goes on with it; any other
 * conversation of the goal is about the page in use, or the goal's own file (packages/ui modules.ts `goalAt`). A goal from
 * before then may have had several, one begun in the place of another: the one last asked there is it, and stays it
 * whatever is said in the others now. One begun in a goal of another library is not it, though that one's overview had the
 * same path. Null before the first question there, or while the folder has no overview. No file of the user's and no table
 * records which one it is. */
export function threadOf(world: World, library: Library, goal: string): string | null {
  const overview = findPage(library, goalPages(world, goal), "overview");
  return overview ? conversationsAbout(world, "note", overview.id, { hows: ["asked"], containers: goalsHere(world), by: "asked", limit: 1 })[0]?.id ?? null : null;
}

/** What a main thread shows of its drafts, lists and lines besides the ones waiting: the ones the user agreed to, oldest
 * first, and the turns that asked for a change to a draft, with the user's words. */
function draftsIn(world: World, thread: string | null): Pick<GoalDetail, "settled" | "revised" | "listed" | "lined"> {
  const made = thread ? proposalsOf(world, thread) : [], drafts = made.filter((proposal) => proposal.steps[0]?.op === WRITE_OP);
  const settled = drafts.flatMap((proposal): GoalSettled[] => {
    const page = (proposal.steps[0]?.input as { page?: unknown } | undefined)?.page;
    if (proposal.state !== "executed" || (page !== "picture" && page !== "route")) return [];
    return [{ id: proposal.id, page, runId: proposal.runId, at: proposal.decidedAt ?? proposal.updatedAt }];
  });
  const listed = made.filter((proposal) => proposal.steps[0]?.op === NEXT_OP && proposal.state === "executed")
    .flatMap((proposal): GoalListed[] => {
      const { mark } = proposal.steps[0].input as { mark: string };
      const undo = eventsAbout(world, { after: 0, subjects: [`goal-next:${mark}`] }).find((event) => event.kind === "goal.next_taken");
      const n = undo ? Number(undo.payload.kept) : proposal.steps.filter((step) => !step.dropped).length;
      return n ? [{ id: proposal.id, n, runId: proposal.runId, at: proposal.decidedAt ?? proposal.updatedAt }] : [];
    });
  const lined = made.filter((proposal) => proposal.steps[0]?.op === LINE_OP && proposal.state === "executed").map((proposal): GoalLined => {
    const { sentence, words, was } = proposal.steps[0].input as GoalLine & { was: GoalLine };
    return { id: proposal.id, sentence, words, was, runId: proposal.runId, at: proposal.decidedAt ?? proposal.updatedAt };
  });
  return { settled, revised: drafts.flatMap((proposal) => (proposal.revisedBy ? [proposal.revisedBy] : [])), listed, lined };
}

/** The folders that may be goals: the ones directly under the goals' folder, or under the one of before. */
function goalFolders(library: Library): string[] {
  const out: string[] = [];
  for (const root of [OLD_ROOT, ROOT]) {
    let names: string[];
    try {
      names = readdirSync(library.folder(root), { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const name of names.sort((a, b) => a.localeCompare(b))) out.push(`${root}/${name}`);
  }
  return out;
}

interface Indexed {
  library: string;
  id: string; folder: string; name: string; sentence: string; deadline: string | null; pace: number | null;
  goal_page: string; picture_page: string | null; route_page: string | null; overview_page: string | null; created: string | null;
  /** As the goal's file says them; null for a file that says nothing, or a colour the shelf does not know. */
  state: string | null; hue: GoalHue | null; in_group: string | null;
  benches: string;
}

interface ScannedGoal {
  was: { folder: string } | GoalPages;
  page: { id: string; text: string; fp: string; file: ReturnType<typeof readGoal> };
}

/** A goal moved as a folder keeps its page names, including where the user has also used an older name. */
function under(pages: GoalPages, folder: string): GoalPages {
  const move = (page: string | null) => page && folder + page.slice(pages.folder.length);
  return { folder, goal: move(pages.goal)!, picture: move(pages.picture), route: move(pages.route), overview: move(pages.overview) };
}

function readFolder(world: World, notes: NotesPages, source: ReturnType<NotesPages["library"]>, { was, page }: ScannedGoal, owner: ReadonlyMap<string, string>, benches: ReadonlyMap<string, GoalBench[]>): Indexed {
  const { library } = source, { folder } = was, { file } = page;
  let id = file.id;
  // A folder made by hand, or a copy of another goal's folder: it gets an id of its own, written in its file.
  if (!id || owner.get(id) !== folder) {
    id = `g${newId().replace(/[^A-Za-z0-9]/g, "")}`;
    const text = setProperty(page.text, "zirma-goal", id);
    // Properties written so that the id is not read back: written, it would get another at every look.
    if (readGoal(text).id !== id) throw new Refused("invalid", "The goal's properties cannot be read");
    if (!notes.save(world, { id: page.id, base: page.fp, text }).ok) throw new Refused("changed", "The goal changed while being indexed");
  }
  const picture = findPage(library, was, "picture"), route = findPage(library, was, "route"), overview = findPage(library, was, "overview");
  if (overview) { const { kept, hand } = overviewItems(library, folder, overview.text); saysOf(world, overview.id, [...kept, ...hand]); }
  return {
    library: source.id, id, folder, name: folder.slice(folder.indexOf("/") + 1), sentence: file.sentence, deadline: file.deadline, pace: file.pace,
    goal_page: page.id, picture_page: picture?.id ?? null, route_page: route?.id ?? null, overview_page: overview?.id ?? null,
    created: file.created,
    state: file.state, hue: isHue(file.color) ? file.color : null, in_group: file.group,
    benches: JSON.stringify(readBenches(world, notes, {
      id: folder, overviews: [...new Set([...(overview ? [overview.id] : []), ...pageIds(folder, "overview")])], overview: overview?.text ?? null,
      known: new Map((benches.get(id) ?? []).map((bench) => [bench.id, bench.page])),
    })),
  };
}

const benchesIn = (row: Record<string, unknown>) => JSON.parse(row.benches as string) as GoalBench[];

const COLUMNS = ["library", "id", "folder", "name", "sentence", "deadline", "pace", "goal_page", "picture_page", "route_page", "overview_page", "created", "state", "hue", "in_group", "benches"] as const;

/** The goal page of a folder, of those it could be: the one the index has or another that says whose it is, else any. */
function goalPageIn(library: Library, folder: string, known: string | undefined): ScannedGoal["page"] | null {
  const candidates = pageIds(folder, "goal").flatMap((id) => {
    const read = library.read(id);
    return read ? [{ id, ...read, file: readGoal(read.text) }] : [];
  });
  return candidates.find((page) => page.id === known && page.file.id)
    ?? candidates.find((page) => page.file.id) ?? candidates.find((page) => page.id === known) ?? candidates[0] ?? null;
}

/** Reads the goals' folders into the index. Says whether anything changed; when it did, devices are told. A folder that
 * cannot be read now stays as the index has it, and the others are read all the same. */
export function indexGoals(world: World, notes: NotesPages): boolean {
  const source = notes.library(world), { library } = source;
  // A disconnected drive is not an empty library.
  if (!library.exists()) return false;
  const rows = world.db.prepare("SELECT * FROM goal_goals WHERE library = ? OR library IS NULL").all(source.id);
  const priorStates = new Map(rows.map((row) => [row.id as string, row.state]));
  const known = new Map(rows.map((row) => [row.id as string, pagesOf(row)]));
  const benches = new Map(rows.map((row) => [row.id as string, benchesIn(row)]));
  const pages = new Map(rows.map((row) => [row.folder as string, pagesOf(row)]));
  const asItWas = (row: Record<string, unknown> | undefined) => (row ? { ...row, library: source.id } as unknown as Indexed : null);
  // Finish identifying every original before making any repairs. A failed read must never look like a copy.
  const owner = new Map<string, string>();
  const scanned: ScannedGoal[] = [], unread = new Map<string, Indexed>();
  for (const folder of goalFolders(library)) {
    const goal = orElse(`goals: read the goal in ${folder}`, () => goalPageIn(library, folder, pages.get(folder)?.goal), undefined);
    if (goal === undefined) {
      const was = asItWas(rows.find((row) => row.folder === folder));
      if (was) unread.set(was.id, was);
    }
    if (!goal) continue;
    const id = goal.file.id, original = id ? known.get(id) : undefined;
    if (id && (!owner.has(id) || original?.folder === folder)) owner.set(id, folder);
    scanned.push({ page: goal, was: original ? under(original, folder) : { folder } });
  }
  return world.tx((db) => {
    const found = new Map(unread);
    for (const one of scanned) {
      const { id } = one.page.file;
      // The folder this id was in cannot be read, so which of the two is the copy is told once it can.
      if (id && unread.has(id)) continue;
      const read = orElse(`goals: read the folder ${one.was.folder}`, () => world.tx(() => readFolder(world, notes, source, one, owner, benches)), null)
        ?? asItWas(id && owner.get(id) === one.was.folder ? rows.find((row) => row.id === id) : undefined);
      if (read) found.set(read.id, read);
    }
    const before = new Map(db.prepare("SELECT * FROM goal_goals").all().map((row) => [row.id as string, JSON.stringify(COLUMNS.map((column) => row[column] ?? null))]));
    let changed = false;
    for (const one of found.values()) {
      if (before.get(one.id) === JSON.stringify(COLUMNS.map((column) => one[column] ?? null))) continue;
      // Only a new explicit archive stops work. Legacy paused/done folders and later manual overrides stay as they are.
      if (one.state === "archived" && priorStates.get(one.id) !== "archived") stopForArchive(world, one.id);
      db.prepare(`INSERT OR REPLACE INTO goal_goals (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`).run(...COLUMNS.map((column) => one[column] ?? null));
      changed = true;
    }
    for (const id of before.keys()) {
      if (found.has(id)) continue;
      db.prepare("DELETE FROM goal_goals WHERE id = ?").run(id);
      changed = true;
    }
    if (changed) recordDomainEvent(world, { kind: "goal.indexed", sameWords: true, subject: "goal", payload: { goals: found.size } });
    return changed;
  });
}

function summary(row: Record<string, unknown>): GoalSummary {
  return {
    library: row.library as string, id: row.id as string, name: row.name as string, folder: row.folder as string, page: row.goal_page as string, overview: row.overview_page as string | null, sentence: row.sentence as string, deadline: row.deadline as string | null, pace: row.pace as number | null,
    state: stateOf(row.state as string | null), hue: isHue(row.hue) ? row.hue : hueOf(row.id as string), group: row.in_group as string | null,
    benches: benchesIn(row),
  };
}

/** Every goal, in the order the user put the folders in (shelf.ts `placeGoals`); the ones never placed after them, the oldest first. */
export function listGoals(world: World): GoalSummary[] {
  return world.db.prepare("SELECT g.* FROM goal_goals g LEFT JOIN goal_places p ON p.id = g.id ORDER BY p.place IS NULL, p.place, g.created IS NULL, g.created, lower(g.name)").all().map(summary);
}

/** One goal as the index has it. */
export const goalOf = (world: World, id: string): GoalSummary => summary(rowOf(world, id));

function rowOf(world: World, id: string): Record<string, unknown> {
  const row = world.db.prepare("SELECT * FROM goal_goals WHERE id = ?").get(id);
  if (!row) throw new Refused("missing", "No such goal");
  return row;
}

/** A goal's pages as the index has them. */
const pagesOf = (row: Record<string, unknown>): GoalPages => ({
  folder: row.folder as string, goal: row.goal_page as string, picture: row.picture_page as string | null, route: row.route_page as string | null, overview: row.overview_page as string | null,
});

/** Where a goal's folder and pages are, as the index last read them: none of its files is opened. */
export function goalPages(world: World, id: string): GoalPages {
  return pagesOf(rowOf(world, id));
}

/** A stale path is never authority to write. Check the library as well as the file's own identity. */
export function checkedPages(world: World, notes: NotesPages, id: string, expectedLibrary?: string): GoalPages {
  const row = rowOf(world, id), { library, id: current } = notes.library(world);
  if (row.library !== current || (expectedLibrary !== undefined && expectedLibrary !== current)) throw new Refused("changed", "The notes library changed");
  const pages = pagesOf(row);
  readOwn(library, pages.goal, id);
  return pages;
}

function ownFile(text: string, id: string) {
  const file = readGoal(text);
  if (file.id !== id) throw new Refused("changed", "Another goal is at this path");
  return file;
}

function readOwn(library: Library, page: string, id: string) {
  const goal = library.read(page);
  if (!goal) throw new Refused("missing", "The goal's file is gone");
  return ownFile(goal.text, id);
}

/** One goal as its files say it now (not as the index last read them): a page that was just edited shows at once. */
export function goalDetail(world: World, library: Library, id: string): GoalDetail {
  const row = rowOf(world, id);
  const known = pagesOf(row), pages: GoalPages = { ...known, overview: findPage(library, known, "overview")?.id ?? null };
  const file = readOwn(library, pages.goal, id);
  const thread = threadOf(world, library, id);
  return {
    library: row.library as string, id, name: row.name as string, folder: pages.folder, page: pages.goal, overview: pages.overview, sentence: file.sentence, words: file.words, why: file.why, reads: file.reads, deadline: file.deadline, pace: file.pace,
    state: stateOf(file.state), hue: isHue(file.color) ? file.color : hueOf(id), group: file.group,
    benches: benchesIn(row),
    pages,
    thread,
    ...draftsIn(world, thread),
  };
}

/** A short name for the goal's folder from its sentence: its first clause, and of a long one the first words, never
 * cut inside a word. The user can change it. */
export function nameFrom(sentence: string, most = 28): string {
  const clause = /^(.{4,}?)[，。；,;！!]/u.exec(sentence.trim())?.[1] ?? sentence;
  const words = [...safeName(clause)];
  if (words.length <= most) return words.join("") || "Goal";
  const cut = words.slice(0, most).join("");
  // In a language written with spaces, back to the last whole word (unless the cut fell between two words anyway).
  const whole = /\s/.test(words[most]!) ? cut : /^(.{8,})\s\S*$/u.exec(cut)?.[1] ?? cut;
  return whole.trim() || "Goal";
}

/** The colour a new folder takes: the first of the seven no folder has yet; when all are taken, the one fewest have. */
function freeHue(world: World): GoalHue {
  const taken = listGoals(world).map((goal) => goal.hue);
  const count = (hue: GoalHue) => taken.filter((one) => one === hue).length;
  return [...GOAL_HUES].sort((a, b) => count(a) - count(b))[0];
}

/** A new goal: its folder, with the goal's own file and its overview, and nothing else in it (docs/design/desk.md v0.7 §3.3).
 * The folder needs a name or the goal's sentence: with a name alone, the sentence is the user's to write once they know
 * it. */
export function createGoal(world: World, notes: NotesPages, input: { sentence?: string; name?: string; group?: string }): { id: string } {
  const { library } = notes.library(world);
  const sentence = (input.sentence ?? "").trim().replace(/\s*\n\s*/g, " ");
  const named = safeName(input.name?.trim() ?? "");
  if (!sentence && !named) throw new Refused("invalid", "A goal needs a name or its sentence");
  const folder = library.freeName(ROOT, named || nameFrom(sentence));
  const id = `g${newId().replace(/[^A-Za-z0-9]/g, "")}`;
  // No heading asking why: nothing is asked of a new goal (desk.md v0.7 §3.3, §10.1). It comes once the user writes why.
  const text = setProperty(`---\nzirma-goal: ${id}\ncreated: ${localDate()}\ncolor: ${freeHue(world)}\n---\n${sentence}\n`, "group", input.group?.trim() || null);
  notes.create(world, { parent: folder, title: NAMES.goal, text });
  notes.create(world, { parent: folder, title: NAMES.overview, text: emptyPage() });
  world.tx(() => recordDomainEvent(world, { kind: "goal.created", subject: `goal:${id}`, payload: { id } }));
  indexGoals(world, notes);
  return { id };
}

export interface GoalPatch { name?: string; sentence?: string; words?: string; why?: string; deadline?: string | null; pace?: number | null; hue?: GoalHue; reads?: string[] }

/** A page of a goal's changed by `change`, over what it says now; tried again on what it says then when another app wrote
 * it in between. What is indexed of it is read again by the caller (`indexGoals`). */
export function rewrite(world: World, notes: NotesPages, page: string, change: (text: string) => string): void {
  const { library } = notes.library(world);
  for (let tries = 0; tries < 3; tries += 1) {
    const read = library.read(page);
    if (!read) throw new Refused("missing", `${page} is gone`);
    const text = change(read.text);
    if (text === read.text || notes.save(world, { id: page, base: read.fp, text }).ok) return;
  }
  throw new Refused("changed", `${page} changed elsewhere; try again`);
}
/** The same for a goal's own file, by its id. */
export const saveOwn = (world: World, notes: NotesPages, id: string, change: (text: string) => string, library?: string): void => rewrite(world, notes, checkedPages(world, notes, id, library).goal, (text) => {
  ownFile(text, id);
  return change(text);
});

/** The sites Zirma may read once the user's change is made: what they added to the list they saw (`base`) and what they
 * took off it, done to the list as it is now. Without one, the list is as given. */
function sitesNow(now: readonly string[], said: readonly string[], base: readonly string[] | undefined): string[] {
  const wanted = readsOf(said.join(","));
  if (!base) return wanted;
  const added = wanted.filter((site) => !base.includes(site));
  return [...now.filter((site) => wanted.includes(site) || !base.includes(site)), ...added.filter((site) => !now.includes(site))];
}

/** The user changes their goal: its sentence, why they want it, its deadline, its pace, its folder's name, its colour, or
 * the sites Zirma may read for it. A sentence taken away takes the words it was made of with it. */
export function updateGoal(world: World, notes: NotesPages, id: string, patch: GoalPatch, base?: GoalPatch, expectedLibrary?: string): { ok: true } {
  const row = rowOf(world, id);
  let pages = checkedPages(world, notes, id, expectedLibrary);
  if (patch.deadline != null && !isDate(patch.deadline)) throw new Refused("invalid", "A deadline is a date");
  const fields = (Object.keys(patch) as (keyof GoalPatch)[]).filter((key): key is Exclude<keyof GoalPatch, "name"> => key !== "name" && patch[key] !== undefined);
  if (patch.name !== undefined && base?.name !== undefined && base.name !== row.name) throw new Refused("changed", "The folder was renamed elsewhere");
  if (patch.name !== undefined && safeName(patch.name) !== row.name) {
    const title = safeName(patch.name);
    if (!title) throw new Refused("invalid", "A goal needs a name");
    const moved = notes.move(world, { id: pages.folder, title });
    pages = under(pages, moved.id);
  }
  if (fields.length) rewrite(world, notes, pages.goal, (was) => {
    const file = ownFile(was, id);
    // Check every retry against what the user actually edited. An unrelated field may have changed.
    if (base) for (const key of fields) {
      // Sites are allowed and taken back one by one (`sitesNow`): one another window allowed does not stand in the way.
      if (key === "reads") continue;
      const current = key === "hue" ? (isHue(file.color) ? file.color : hueOf(id)) : file[key];
      if (base[key] !== undefined && JSON.stringify(base[key]) !== JSON.stringify(current)) throw new Refused("changed", "This field changed elsewhere");
    }
    let text = was;
    if (patch.sentence !== undefined || patch.why !== undefined) text = writeGoal(text, { sentence: patch.sentence, why: patch.why }, WHY);
    const words = patch.words ?? (patch.sentence === "" ? "" : undefined);
    if (words !== undefined) text = setProperty(text, "words", words || null);
    if (patch.deadline !== undefined) text = setProperty(text, "deadline", patch.deadline);
    if (patch.pace !== undefined) text = setProperty(text, "pace", patch.pace === null ? null : String(patch.pace));
    if (patch.hue !== undefined) text = setProperty(text, "color", patch.hue);
    if (patch.reads !== undefined) { const sites = sitesNow(file.reads, patch.reads, base?.reads); text = setProperty(text, "reads", sites.length ? sites.join(", ") : null); }
    return text;
  });
  world.tx(() => recordDomainEvent(world, { kind: "goal.updated", subject: `goal:${id}`, payload: { id, fields: Object.keys(patch) } }));
  indexGoals(world, notes);
  return { ok: true };
}

/** The big picture's, the route's or the overview's page, made if the folder does not have it yet (a folder made by
 * hand, or before goals had overviews). */
export function ensurePage(world: World, notes: NotesPages, id: string, which: "picture" | "route" | "overview"): { page: string } {
  const { library } = notes.library(world);
  const pages = checkedPages(world, notes, id), { folder } = pages;
  const found = findPage(library, pages, which);
  if (found) return { page: found.id };
  // The page alone was deleted, and those under it are still there: the page of that folder, not a second of the name.
  const left = [...(pages[which] ? [pages[which]] : []), ...pageIds(folder, which)].find((id) => existsSync(library.folder(id)));
  const text = emptyPage();
  if (left && !notes.save(world, { id: left, base: null, text }).ok) throw new Refused("changed", "The page changed elsewhere; try again");
  const page = left ?? notes.create(world, { parent: folder, title: NAMES[which], text }).id;
  indexGoals(world, notes);
  return { page };
}

/** The goal's folder goes to the notes' trash. Returns the entry in the notes' history that puts it back. */
export function removeGoal(world: World, notes: NotesPages, id: string, expectedLibrary?: string): { entry: string | null } {
  const { folder } = checkedPages(world, notes, id, expectedLibrary);
  const { entry } = notes.trash(world, folder);
  world.tx(() => recordDomainEvent(world, { kind: "goal.removed", subject: `goal:${id}`, payload: { id } }));
  indexGoals(world, notes);
  return { entry };
}

/** Puts a removed goal's folder back. Refused when it can no longer be (`NotesPages.restore`). */
export function restoreGoal(world: World, notes: NotesPages, entry: string): { ok: true } {
  const answer = notes.restore(world, entry);
  indexGoals(world, notes);
  return answer;
}
