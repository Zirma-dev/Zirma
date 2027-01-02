/** What is typed in the line under the todo page, Today and the calendar (docs/design/one-line.md 2.2, 2.8): a sentence lands at once as a todo
 * for today, word for word, and is then said to Zirma with that todo named; Zirma makes it right where it is (what it
 * is called, its day, its hour, its area), or proposes the event it is, or takes it back when the words were a
 * question after all. An event whose day and hour the words said outright, with nothing in the calendar then, is
 * written straight in from here (the window the words were typed in says the yes they amount to, 2.4); any other
 * waits for one tap where the page shows it. Meanwhile the row says Zirma is reading; when it is done, the line at the window's foot says
 * where the todo went, with a way to take the whole thing back.
 *
 * Nothing of this is kept on the todo: "being read" is a run still going whose message names the todo, so it shows on
 * every device and never sticks. A line that could not be read stays as typed, on today, and says so: at the window's
 * foot, and on its row with a way to read it again (2.6). Which lines this device put down is kept on it until they are
 * read, so another page, or a phone that went to another app meanwhile, still finishes them. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CoreEvent, Proposal, Run } from "@zirma/protocol";
import type { TodoSnapshot } from "@zirma/module-todo/types";
import type { Client } from "../api.ts";
import { useClient } from "../client.tsx";
import { quietly } from "../failure.ts";
import { t } from "../i18n/index.ts";
import type { PageLine } from "./about.ts";
import { needsDetails } from "./ProposalSteps.tsx";
import { standing } from "./ask.ts";
import { storedJson, storeJson } from "../stored.ts";
import { localDate } from "../time.ts";
import { lands, readLine } from "./read.ts";
import { useTell } from "./Tell.tsx";
import { landedTodo, NOTHING_SAID, plain, saidOf, toldText, unreadText, type CalendarSeen, type Said, type Slip } from "./said.ts";

type Item = TodoSnapshot["todos"][number];

const SaidContext = createContext<Said>(NOTHING_SAID);
export const SaidProvider = SaidContext.Provider;
/** What the rows show of the lines being read (said.ts). */
export const useSaid = () => useContext(SaidContext);

/** The todos a run added that are still there, from its receipts. */
function addedBy(receipts: readonly CoreEvent[] | undefined, todos: readonly Item[]): Item[] {
  const ids = new Set((receipts ?? []).filter((event) => event.kind === "todo.added").map((event) => String(event.payload.todoId)));
  return todos.filter((todo) => ids.has(todo.id) && !todo.done);
}

/** A line this window put down: its todo as it was put down (`revision`), the words, and the day they were typed.
 * `at`: when it was said to Zirma. */
interface Put { todo: string; revision: string; words: string; day: string; at: number }

const KEPT = "zirma.said";
/** A line said longer ago than this is not finished by itself any more: its event waits for a tap like any other. */
const KEEP_MS = 24 * 60 * 60_000;
const isPut = (value: unknown): value is Put => {
  const put = value as Partial<Put> | null;
  return typeof put === "object" && put !== null && [put.todo, put.revision, put.words, put.day].every((text) => typeof text === "string") && typeof put.at === "number";
};
/** The lines this device put down that nobody has finished yet, by their run. */
function keptPuts(): Map<string, Put> {
  const kept = storedJson(KEPT);
  return new Map(Object.entries(typeof kept === "object" && kept !== null ? kept : {}).filter((entry): entry is [string, Put] => isPut(entry[1]) && Date.now() - entry[1].at < KEEP_MS));
}
const keepPut = (run: string, put: Put) => storeJson(KEPT, Object.fromEntries(keptPuts().set(run, put)));
/** Takes a line to finish it. False when another window of this device has: each is finished once. */
function claimPut(run: string): boolean {
  const kept = keptPuts();
  if (!kept.delete(run)) return false;
  storeJson(KEPT, Object.fromEntries(kept));
  return true;
}

/** With no model to read it (not signed in, off line, a run that failed), a line the rule reader reads whole, one
 * thing with its day or hour, gets that title and day; any other stays as typed (one-line.md 2.6). The day it was
 * put down is the day its words are read from. Only a todo still as it was put down: one changed since (by hand, on
 * another device, by the run before it failed) is refused by the home node and keeps what it has. */
async function byRules(api: Pick<Client, "op">, put: Put): Promise<Partial<Item> | undefined> {
  const read = readLine(put.words, put.day);
  if (read.length !== 1) return undefined;
  const [one] = read, day = one.day ?? put.day;
  const patch = { title: one.title, due: one.through ?? day, ...(one.through ? { startDate: day } : {}), ...(one.start ? { at: one.start } : {}) };
  await api.op("todo.update", { id: put.todo, revision: put.revision, patch });
  return patch;
}

export interface SaidInput {
  line: PageLine | undefined;
  runs: readonly Run[];
  proposals: readonly Proposal[];
  receipts: Readonly<Record<string, CoreEvent[]>>;
  todos: readonly Item[];
  /** What is in the calendar, to say what a proposed event runs into; none connected: nothing. */
  calendar?: CalendarSeen;
  today: string;
  /** What a line is read by (Settings); null for the engine's own default. */
  preferredModel?: string | null;
  /** The area being looked at: a line put down while it is picked goes into it. */
  area?: string;
  /** The page shows no todos (the calendar): the foot says so of a line that turned out to be only a todo. */
  away?: boolean;
}

/** Takes the line's plain words as todos, follows what Zirma makes of them, and answers what the rows show. */
export function useSaidLine(input: SaidInput): Said {
  const api = useClient();
  const tell = useTell();
  const { line, runs, proposals, receipts, todos, calendar, preferredModel } = input;
  const now = useRef(input);
  now.current = input;
  /** The lines this window put down and has not yet said the end of, by their run. */
  const mine = useRef<Map<string, Put>>(undefined as never);
  mine.current ??= keptPuts();
  /** The ones this device could not keep (no storage): only this window knows them. */
  const loose = useRef(new Set<string>());
  const follow = useCallback((run: string, put: Put) => {
    mine.current.set(run, put);
    if (!keepPut(run, put)) loose.current.add(run);
  }, []);

  const take = useCallback((typed: string) => {
    const words = typed.trim();
    const page = now.current.line;
    if (!page || !lands(words)) return null;
    return (async () => {
      const { today: day, area } = now.current;
      const todo = (await api.op("todo.add", { title: words, said: words, due: day, ...(area ? { area } : {}) })).result as { id: string; revision: string };
      const put: Put = { todo: todo.id, revision: todo.revision, words, day, at: Date.now() };
      const say = async () => { follow((await page.land(words, { id: `todo:${todo.id}`, title: words.slice(0, 200) })).id, put); };
      try { await say(); } catch {
        // Zirma was not reached. The todo is down as typed, and the words can be said again, unless they arrived after
        // all and only the answer was lost.
        tell.say({ text: t("said.unreached"), retry: () => {
          const arrived = now.current.runs.find((run) => landedTodo(run) === todo.id);
          if (arrived) follow(arrived.id, put);
          else say().catch((error: unknown) => tell.failed(error));
        } });
      }
    })();
  }, [api, tell, follow]);
  // Detailed and amended proposals wait in the full view. A time on the row cannot stand in for those steps.
  const all = useMemo(() => saidOf(runs, proposals.filter((proposal) =>
    proposal.updatedAt === proposal.createdAt && !proposal.steps.some(needsDetails)), todos, calendar), [runs, proposals, todos, calendar]);
  const latest = useRef(all);
  latest.current = all;
  /** Events of this window's lines that are being written straight in, and the ones that would not go in. */
  const writing = useRef(new Set<string>());
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    /** Once a line is read: its plain events go into the calendar, and the foot says where the todo is, with Undo. */
    const finish = async (runId: string, made: Item[], slips: Slip[]) => {
      const written: Slip[] = [];
      const automatic = slips.filter(plain);
      for (const slip of automatic) {
        // One that does not go in stays on the row as a slip to tap, which says why when tapped.
        await quietly(api.accept(slip.proposal).then(() => written.push(slip)), "best-effort");
        if (!written.includes(slip)) setRefused((was) => new Set(was).add(slip.proposal.id));
      }
      // The todos as they stand when the line says where they are: Undo removes those, and leaves one changed after.
      const added = made.map((one) => now.current.todos.find((todo) => todo.id === one.id) ?? one);
      const undo = () => {
        const waiting = now.current.proposals.filter((proposal) => proposal.runId === runId && proposal.state === "open");
        Promise.all([
          ...added.map((one) => api.op("todo.delete", { id: one.id, revision: one.revision })),
          ...waiting.map((proposal) => api.decline(proposal.id)),
          ...written.flatMap((slip) => slip.events.flatMap((event) => (event.made ? [api.op("calendar.delete", event.made)] : []))),
        ]).then(() => tell.say({ text: t("said.undone") }), (error: unknown) => tell.failed(error));
      };
      const text = written.length < automatic.length ? t("said.checkCalendar") : toldText(added, now.current.today, { written: written.flatMap((slip) => slip.events).length, away: now.current.away && !slips.length });
      tell.say({ text, undo });
    };
    /** Words nobody could read: they stay as typed, or on the day the rules find in them, and it is said so. */
    const unread = async (run: Run, todo: Item, put: Put) => {
      let read: Partial<Item> | undefined;
      await quietly(byRules(api, put).then((patch) => { read = patch; }), "best-effort");
      tell.say({ text: unreadText({ ...todo, ...read }, run, now.current.today), look: () => now.current.line?.showTurn(run.conversationId) });
    };
    // A page that has no todo list yet (it is still being read in) cannot tell a todo that is gone from one not here.
    if (!line) return;
    for (const [runId, put] of mine.current) {
      const run = runs.find((candidate) => candidate.id === runId);
      const where = run ? standing(run) : "busy";
      if (!run || where === "busy") continue;
      mine.current.delete(runId);
      if (!loose.current.delete(runId) && !claimPut(runId)) continue;
      const todo = todos.find((candidate) => candidate.id === put.todo);
      // It asks something, or the words were not a todo and its answer is in words: that is the card's to show.
      if (where === "waiting" || !todo) { now.current.line?.showTurn(run.conversationId); continue; }
      // Stopped by the user: they know.
      if (run.state === "cancelled") { void quietly(byRules(api, put), "best-effort"); continue; }
      if (run.state !== "completed") { void unread(run, todo, put); continue; }
      const slips = [...all.slips.values()].filter((slip) => slip.proposal.runId === runId);
      for (const slip of slips.filter(plain)) writing.current.add(slip.proposal.id);
      void finish(runId, [todo, ...addedBy(receipts[runId], todos).filter((other) => other.id !== todo.id)], slips);
    }
  }, [line, runs, todos, receipts, all, api, tell]);

  /** An API is paid for, so a line goes to one only when the user says so each time: read again by itself, it goes back
   * to their own model, whatever it was moved to before. */
  const again = useCallback(async (id: string, by: "own" | "api" = "own") => {
    const { todos: list } = now.current, run = latest.current.unread.get(id), todo = list.find((one) => one.id === id);
    if (!run || !todo?.said) return;
    const put: Put = { todo: id, revision: todo.revision, words: todo.said, day: localDate(todo.createdAt), at: Date.now() };
    try {
      if (by === "own") await api.updateConversation(run.conversationId, { model: null });
      follow((await api.again(run.id)).run.id, put);
    } catch (error) { tell.failed(error); }
  }, [api, tell, follow]);

  /** The same, asked for on the card the line at the foot opened, which offers only an API. */
  const againFrom = useCallback((run: Run) => {
    const id = landedTodo(run);
    return id !== null && latest.current.unread.get(id)?.id === run.id ? again(id, "api") : null;
  }, [again]);
  const placeAsk = line?.placeAsk;
  // What the line says on this page is the page's (page.tsx `hint`); here it is only told to take the words.
  useEffect(() => placeAsk?.({ take, again: againFrom }), [placeAsk, take, againFrom]);

  // A plain event of a line typed here never shows as a slip: it is on its way into the calendar, unless it would
  // not go in.
  return useMemo(() => {
    const hidden = (slip: Slip) => plain(slip) && !refused.has(slip.proposal.id) && (writing.current.has(slip.proposal.id) || (!!slip.proposal.runId && mine.current.has(slip.proposal.runId)));
    const slips = new Map([...all.slips].filter(([, slip]) => !hidden(slip)));
    const shown = all.unread.size ? { ...all, again, preferredModel } : all;
    return slips.size === all.slips.size ? shown : { ...shown, slips, writing: new Set([...all.slips.values()].filter(hidden).map((slip) => slip.proposal.id)) };
  }, [all, refused, again, preferredModel]);
}
