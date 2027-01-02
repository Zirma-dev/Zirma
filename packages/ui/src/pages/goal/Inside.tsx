/** An open goal (docs/design/desk.md §17): its side (GoalSide.tsx), and beside it its overview (Overview.tsx) or what is
 * open, one item or two side by side (MiddleSheets.tsx, useMiddle.ts). This holds what they share: what the goal has and what it
 * is called, its workbenches, its main thread, and where a question in the ask bar goes. Another goal is another one of
 * these; within one, nothing is drawn anew that stays open. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MAIN_THREAD, siteOf, type GoalDetail, type GoalSummary } from "@zirma/module-goals/types";
import type { NotePage, NotesSnapshot } from "@zirma/module-notes/types";
import type { Conversation } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { mainAbout, type GoalPlace } from "../../modules.ts";
import { atTodo } from "../../noteItem.ts";
import { Icon } from "../../shell/icons.tsx";
import type { PageBar } from "../../shell/page.ts";
import { useTell } from "../../shell/Tell.tsx";
import { useArchive } from "../../shell/useArchive.tsx";
import type { Flash } from "../note/useOpenPage.ts";
import { useBenchActs } from "./benchActs.ts";
import { doHere, withMain, type Bench } from "./benchBook.ts";
import { MiddleSheets, ONE_UNDER, type ChatDrawn } from "./MiddleSheets.tsx";
import { visited } from "./benches.ts";
import { FolderFrame, LibraryMissing, useDrawer, type ForNotes } from "./folder.tsx";
import { useGoalOp } from "./goalOp.ts";
import { ownPage, useChatsIn } from "./lists.ts";
import { MainClock } from "./MainClock.tsx";
import type { ItemInfo } from "./names.tsx";
import {
  arrived, asked, benchOfPair, benchOut, besideOf, cleared, middleScope, filled, goesOnAt, halfOf, hasRoom, inUse, isAnswer, isPage, isChat, isItem, isWeb, entryOf, entriesOf,
  laid, namedOf, NEW_CHAT, setAside, THREAD_ITEM, pairOf, placed, chatOf, chatItem, itemFrom, turned, webAt, webItem, withBlank, type MiddleState, type Sheet,
} from "./middle.ts";
import { NextNow } from "./NextNow.tsx";
import { Overview } from "./Overview.tsx";
import type { SheetChat, ChatToNotes } from "./ChatSheet.tsx";
import { unfoldGroup } from "./folds.ts";
import { GoalBar } from "./GoalBar.tsx";
import { resultsSeen, seeResults } from "./seen.ts";
import { GoalSide } from "./GoalSide.tsx";
import { isTheirs, useGoalItems, type OpenGoal } from "./openGoal.ts";
import type { ChatActs, GoalTalk } from "./SideChats.tsx";
import { kept, notesShared } from "./shared.ts";
import { useSideNotes } from "./sideNotes.tsx";
import { ThreadContext, type Thread } from "./thread.ts";
import { useThreadDrafts, type ThreadPageKind } from "./ThreadDrafts.tsx";
import { GivenIn, Results, resultsBetween, ThreadTurn, useResults } from "./ThreadTurn.tsx";
import { useBenches } from "./useBenches.ts";
import { useMiddle } from "./useMiddle.ts";
import { useTalkTuning } from "./useTalkTuning.tsx";
import { WebEye } from "./WebEye.tsx";
import { hasPanes, usePanesClosed } from "./webPanes.ts";

const NONE_SETTLED: GoalDetail["settled"] = [];
const NONE_REVISED: GoalDetail["revised"] = [];
const NONE_LISTED: GoalDetail["listed"] = [];
const NONE_LINED: GoalDetail["lined"] = [];
const NO_PAGES: readonly NotePage[] = [];
/** How long the words a link pointed at stay marked in the page it opened. */
const FLASH_MS = 4000;

/** What the rest of the goals page asks of the goal that is open. */
export interface GoalActions {
  /** Goes elsewhere, once what is open here has its words saved. */
  leave(go: () => void): void;
}

export function Inside({ actions, refresh, goal, main, reread, problem, where, notes, covers, hidden, info, side, bar, go, settings, onAll, reads, setReads, chat, conversations, forNotes }: {
  actions: { current: GoalActions | null };
  refresh(): void;
  goal: GoalSummary;
  /** Its main thread as the goal was last read (goal.detail): the conversation, the drafts and lists agreed and the
   * changes asked in it, and its pages; null until the goal is read. */
  main: Pick<GoalDetail, "words" | "thread" | "settled" | "revised" | "listed" | "lined" | "pages"> | null;
  /** Reads the goal again (its main thread is another, a draft came, went, or was agreed). */
  reread(): void;
  /** That the goal itself could not be read, with the way to try again; null while it could. */
  problem: ReactNode;
  /** What the address names. */
  where: GoalPlace;
  notes: NotesSnapshot | undefined;
  covers: ReadonlySet<string>;
  /** The pages of goals, which the notes' own lists leave out: a page from outside the folder is shown as it is on the
   * notes' page. */
  hidden: ReadonlySet<string>;
  /** What everything the app has is called. */
  info: ItemInfo;
  side: HTMLElement | null;
  bar: PageBar | null;
  go(page: string, address?: string): void;
  /** The goal's own card, at the top of its side; and the way back to every goal. */
  settings: ReactNode;
  onAll(): void;
  /** The sites Zirma may read in this goal, null until it is read; and the way to change them, from the eye in the bar. */
  reads: readonly string[] | null;
  setReads(next: string[]): Promise<void>;
  chat: SheetChat;
  /** Every conversation: what they are called, and which can be put beside a page. */
  conversations: readonly Conversation[] | undefined;
  forNotes: ForNotes;
}) {
  const tell = useTell(), op = useGoalOp();
  const line = forNotes.line;
  const api = useClient(), { position } = api;
  const [shared] = useState(() => notesShared(position));
  const pages = notes?.pages;

  /* ── Its main thread ── */
  const read = main?.thread ?? null;
  /** The main thread just begun here, until the goal read again says so. Once there is one it stays the same (§17.3). */
  const [begun, setBegun] = useState<{ was: string | null; id: string } | null>(null);
  const thread = begun && begun.was === read ? begun.id : read;

  /* ── What is open ── */
  const middle = useMiddle({ goal, thread, where, pages, covers, shared, bar, go });
  const { state, apply, arrive, there, leave, now } = middle;
  const used = namedOf(state), other = besideOf(state);
  /** Nothing is out. A blank page of the browser is out, though a question there is about nothing, as on the overview. */
  const onOverview = !state.left;
  const rows = withMain(useBenches(goal), thread);
  const out = benchOut(state, rows);
  // What is open is a view to go back to from the shelf (recent.ts); its overview is not.
  const openId = out?.id ?? null, some = used !== null;
  useEffect(() => { if (some) visited(goal.id, openId); }, [goal.id, openId, some]);

  /* ── What it has ── */
  const { has, listed: hasLists, failed } = useGoalItems(goal, { pages, covers, info, conversations, shared }), { pool, lists } = has;
  usePanesClosed(goal.id, state, useMemo(() => (hasLists ? (item: string) => isTheirs({ goal, lists }, item) : null), [hasLists, goal, lists]));
  const benchActs = useBenchActs(goal, shared);

  /* ── Opening ── */
  // The words a link pointed at (its heading), for the page it opens: brought into view once, then let go.
  const [flash, setFlash] = useState<Flash | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  /** Pressed: it fills the middle. A web page only where the app has a pane for it, or where its card is out already;
   * elsewhere it opens in the user's browser. */
  const open = useCallback((item: string) => {
    if (isWeb(item) && !hasPanes && halfOf(now(), item) === null) window.open(item, "_blank", "noopener");
    else apply((was) => filled(was, item));
  }, [apply, now]);
  const beside = useCallback((item: string) => apply((was) => (hasRoom(was, item) ? placed(was, item) : filled(was, item))), [apply]);
  const [width, setWidth] = useState(() => window.innerWidth), narrow = width < ONE_UNDER;
  const browse = useCallback((address?: string) => { if (address) beside(webItem(address)); else apply((was) => withBlank(was, narrow)); }, [apply, beside, narrow]);
  const toOverview = useCallback(() => leave(() => apply(cleared)), [leave, apply]);
  const openBench = useCallback((bench: Pick<Bench, "items">) => {
    const items = bench.items.map(itemFrom);
    if (items.some((item) => !isPage(item) || there(item))) apply((was) => laid(was, items, there));
    else tell.say({ text: t("bench.gone") });
  }, [apply, there, tell]);
  /** A page named by something here (a link in a page, a conversation, a row of the tree): it fills the middle; the
   * overview's own page is the overview, and a workbench's is that workbench. */
  const follow = useCallback((address: string, words?: Flash["words"]) => {
    const { page } = atTodo(address), bench = goal.benches.find((one) => one.page === page), row = bench && rows.find((one) => one.id === bench.id);
    if (row) { openBench(row); return; }
    if (covers.has(page)) { if (page.startsWith(`${goal.folder}/`)) toOverview(); else go("note.list", page); return; }
    setFlash(words ? { page, words } : null);
    apply((was) => filled(was, page));
  }, [goal, rows, openBench, covers, toOverview, go, apply]);
  useEffect(() => {
    actions.current = { leave };
    return () => { actions.current = null; };
  }, [actions, leave]);

  // An address of a workbench, or of what was open last: laid out, and the address then says what is in use.
  const named = middle.named;
  useEffect(() => {
    if (!where.open || (named && !where.benchId) || !pages) return;
    const bench = where.benchId && rows.find((one) => one.id === where.benchId);
    if (bench) arrive((was) => { const both = laid(was, bench.items.map(itemFrom), there); return named && halfOf(both, named) ? { ...both, use: halfOf(both, named)! } : both; });
    else if (!where.benchId) arrive((was) => (was.left ? was : laid(was, was.last ?? [], there)));
    else if (named) arrive((was) => filled(was, named));
    else { tell.say({ text: t("desks.missing") }); arrive(cleared); }
  }, [where.open, where.benchId, named, pages, rows, arrive, there, tell]);

  /* ── Two side by side ── */
  const pair = pairOf(state);
  const answer = [state.left, state.right].some((one) => one && isAnswer(state, one.page));
  const called = pair && !out && !answer && entriesOf(pair).length === 2 ? info.name(pair.findLast(isPage) ?? pair[0], state.web) : null;
  /** Something dragged in took the place of one of an open workbench's two: the workbench is those two from then on. */
  const onReplaced = (before: MiddleState, after: MiddleState) => {
    const bench = benchOut(before, rows), next = pairOf(after);
    if (!bench || !next || entriesOf(next).length < 2) return;
    kept(shared, next.filter((item) => item !== null));
    doHere(goal, { op: "goal.bench_hold", bench: bench.id, items: next.map((item) => bench.items.find((entry) => isItem(entry, item)) ?? entryOf(item)!) });
    tell.say({
      text: t("bench.changed", { name: bench.name || t("thing.desk") }),
      undo: () => {
        doHere(goal, { op: "goal.bench_hold", bench: bench.id, items: [...bench.items] });
        apply((was) => (pairOf(was)?.join() === next.join() ? { ...laid(was, bench.items.map(itemFrom), there), use: before.use } : was));
      },
    });
  };

  const opened = useMemo<OpenGoal>(() => ({ ...has, goal, middle: state, there, open, beside, browse }), [has, goal, state, there, open, beside, browse]);
  /** What the goal has: its main thread, its pages (the latest first), what it has from elsewhere. */
  const all = useMemo(() => [...new Set([
    THREAD_ITEM,
    ...(pages ?? NO_PAGES).filter((one) => ownPage(one, goal, covers)).sort((a, b) => b.mtime - a.mtime).map((one) => one.id),
    ...lists.kept.map(itemFrom),
  ])].filter((one) => !isPage(one) || there(one)), [lists, pages, goal, covers, there]);

  /* ── Conversations ── */
  const overview = main?.pages.overview ?? null;
  // The main thread is the conversation about the goal's overview: opened in a folder without one, it is given one.
  const noOverview = !!main && !overview && (used === THREAD_ITEM || other === THREAD_ITEM);
  useEffect(() => { if (noOverview) op("goal.page", { id: goal.id, library: goal.library, which: "overview" }).then(reread, (error: unknown) => tell.failed(error)); }, [noOverview, op, goal.id, goal.library, reread, tell]);
  const idOf = (item: string) => (item === THREAD_ITEM ? thread : item === NEW_CHAT ? null : chatOf(item));
  const begunIn = useChatsIn(goal.id);
  /** Its conversations but the main thread, the latest first: begun in it, or put in it before. */
  const talks = useMemo<GoalTalk[]>(() => {
    const said = new Map(conversations?.map((one) => [one.id, one])), at = (id: string) => said.get(id)?.updatedAt ?? begunIn.find((one) => one.id === id)?.updatedAt ?? "";
    const held = [...lists.kept, ...rows.flatMap((row) => row.items)].flatMap((entry) => (entry.kind === "chat" && entry.id !== MAIN_THREAD ? [entry.id] : []));
    return [...new Set([...begunIn.map((one) => one.id), ...held])].filter((id) => id !== thread).sort((a, b) => at(b).localeCompare(at(a)))
      .map((id) => ({ item: chatItem(id), name: info.name(chatItem(id)), unread: !!said.get(id)?.unreadReplyId }));
  }, [conversations, lists.kept, rows, begunIn, thread, info]);
  // One archived leaves the middle too.
  const { archive, archiveError, asking, dialogs } = useArchive(async (conversation, ...how) => {
    await chat.onArchive(conversation, ...how);
    apply((was) => [was.left, was.right].reduce((now, one) => (one && chatOf(one.page) === conversation.id ? setAside(now, one.key) : now), was));
  });
  const chats: ChatActs = {
    list: talks,
    begin: () => { unfoldGroup(goal.id, "chat"); if (used === NEW_CHAT) line?.focus(); else open(NEW_CHAT); },
    rename: (item, title) => { api.updateConversation(chatOf(item)!, { title }).catch((error: unknown) => tell.failed(error)); },
    archive: (item) => { const one = conversations?.find(({ id }) => id === chatOf(item)); if (one) void archive(one); },
    problem: asking ? null : archiveError,
  };
  const library = notes?.library.id;
  /** Where "Keep in notes" saves a conversation: as a page of the folder, read with what it was about (a page), else with the
   * overview. Nowhere while there is neither. */
  const toNotesOf = (about: string | null): ChatToNotes | null => {
    const from = about && isPage(about) && info.page(about) ? about : overview;
    return library && from ? { library, pages: pool.pages, reads: [from], name: about && isPage(about) ? info.name(about) : goal.name, parent: goal.folder } : null;
  };
  const chatOn = ({ key, page }: Sheet): ChatDrawn => {
    const isMain = page === THREAD_ITEM, id = idOf(page);
    return {
      id, toNotes: toNotesOf(!isMain && state.chat?.id === id ? state.chat?.about ?? null : null),
      fresh: id === null ? undefined : () => apply((was) => turned(was, key, NEW_CHAT)),
      tools: isMain ? <MainClock goal={goal.id} onChange={() => go("core.automations")} /> : undefined,
    };
  };
  const pageOf = main?.pages;
  const openKind = useCallback((kind: ThreadPageKind) => { const page = pageOf?.[kind]; if (page) follow(page); }, [pageOf, follow]);
  const { proposals } = forNotes, listed = main?.listed ?? NONE_LISTED, lined = main?.lined ?? NONE_LINED;
  const drafts = useThreadDrafts({ thread, settled: main?.settled ?? NONE_SETTLED, revised: main?.revised ?? NONE_REVISED, proposals, line, reread, open: openKind });
  const results = useResults(goal.id), latest = results.at(-1)?.at ?? "", mainOut = used === THREAD_ITEM || other === THREAD_ITEM;
  useEffect(() => { if (mainOut && latest) seeResults(goal.id, latest); }, [mainOut, latest, goal.id]);
  const mainThread = useMemo<Thread>(() => ({
    id: thread, said: drafts.said,
    // A new goal is asked what it is for; one that has said so, only where it is.
    blank: <>
      {goal.sentence ? <p>{t("theme.main.ask", { name: goal.name })}</p> : <p><b>{t("theme.main.first", { name: goal.name })}</b><br />{t("theme.main.first.drop")}</p>}
      <Results results={resultsBetween(results, "", undefined)} open={open} />
    </>,
    under: (turn) => <><ThreadTurn turn={turn} opened={opened} proposals={proposals} listed={listed} lined={lined} results={results} reread={reread} />{drafts.under(turn.run.id)}</>,
    given: ({ receipts }) => <GivenIn receipts={receipts} opened={opened} />,
  }), [thread, drafts, goal.sentence, goal.name, results, open, opened, proposals, listed, lined, reread]);

  /* ── The ask bar ── */
  // It is drawn at the foot of the one in use, and says what a question there is about; on a web page the Mac app shows, it
  // has the page's eye, and in a conversation what that one runs on, with no words in it: what is written goes on there.
  // On the overview, and in the main thread, a question goes to the main thread; under anything else, to the last
  // conversation about it, or a new one, which opens beside it (`asked`).
  const [askSlot, setAskSlot] = useState<HTMLDivElement | null>(null);
  const toMain = used === null || used === THREAD_ITEM;
  const hint = used === null || (used === THREAD_ITEM && !thread) ? t("ask.hint.thing") : used === NEW_CHAT || isChat(used) ? "" : t(isWeb(used) ? "ask.hint.web" : "ask.hint.page");
  const site = used !== null && isWeb(used) && hasPanes ? siteOf(webAt(state, used)) : null;
  const sees = !!site && !!reads?.includes(site);
  // The eye goes to the ask bar, and the bar taking something new draws the app, this goal with it, again: so the eye is
  // new only when the site or whether Zirma reads it is. Made with `reads` and `setReads`, which come anew as the app is
  // drawn, it kept the goal drawing itself without end, until the Mac app's page ran out of memory.
  const readsNow = useRef({ reads, setReads });
  readsNow.current = { reads, setReads };
  const readsKnown = reads !== null;
  const eye = useMemo(() => (site && readsKnown
    ? <WebEye site={site} open={sees} set={async (see) => {
      const { reads: sites, setReads: set } = readsNow.current;
      if (sites) await set(see ? [...sites.filter((one) => one !== site), site] : sites.filter((one) => one !== site));
    }} />
    : undefined), [site, sees, readsKnown]);
  const talking = used !== null && isChat(used) ? used : null;
  const { chip, tuning } = useTalkTuning({ item: talking, id: talking && idOf(talking), conversations, preferredModel: chat.preferredModel });
  const placeAsk = line?.placeAsk, holdTalks = line?.holdTalks, extra = eye ?? chip;
  useEffect(() => placeAsk?.({ slot: onOverview ? null : askSlot, hint, extra }), [placeAsk, onOverview, askSlot, hint, extra]);
  // Asked on the overview: the bar is drawn anew at the foot of the main thread, which comes in its place. The cursor goes
  // there too, for the next words, once the bar is (a frame or two from now).
  // A new goal starts in its main thread, with its line to answer; and so does another conversation, wherever it is begun.
  const writesOn = useRef(where.chat === THREAD_ITEM && !goal.sentence), focusBar = line?.focus;
  useEffect(() => {
    if (!askSlot || !writesOn.current) return;
    writesOn.current = false;
    requestAnimationFrame(() => focusBar?.());
  }, [askSlot, focusBar]);
  const begins = used === NEW_CHAT && !!askSlot;
  useEffect(() => { if (begins) requestAnimationFrame(() => focusBar?.()); }, [begins, focusBar]);
  // Only a conversation in sight is held, so its answers come with no card: put away, or the one of the two not shown in a
  // narrow window, its answers come as they would elsewhere.
  const goesOn = toMain ? thread : goesOnAt(state);
  const seen = [used, narrow ? null : other].find((one) => one !== null && isChat(one));
  const holding = seen ? idOf(seen) : null;
  const about = useMemo(() => (toMain ? mainAbout(goal, pages ?? NO_PAGES) : undefined), [toMain, goal, pages]);
  useEffect(() => holdTalks?.({
    goesOn, holding, open: about, tuning,
    take: (id) => {
      if (!toMain) { apply((was) => (inUse(was) === used ? asked(was, id) : was)); return; }
      if (id !== thread) { setBegun({ was: read, id }); reread(); }
      writesOn.current = used === null;
      apply((was) => (namedOf(was) === null ? arrived(was, THREAD_ITEM) : was));
    },
  }), [holdTalks, goesOn, holding, about, tuning, toMain, used, thread, read, reread, apply]);

  /* ── Drawn ── */
  /** The middle's own width says whether two items can show side by side: not the window's (the side stands beside it, and
   * Zirma's panel may be open). Measured as it is put on the page, before it is first seen, and watched. */
  const sized = useCallback((box: HTMLDivElement | null) => {
    if (!box) return;
    setWidth(box.getBoundingClientRect().width);
    const watcher = new ResizeObserver(([entry]) => { if (entry) setWidth(entry.contentRect.width); });
    watcher.observe(box);
    return () => watcher.disconnect();
  }, []);
  // The page the goal's own facts are kept in (its sentence, its colour) is said by the overview, not listed.
  const unlisted = useMemo(() => new Set([...covers, goal.page]), [covers, goal.page]);
  const drawer = useDrawer(), { tuck } = drawer;
  const own = useSideNotes({ opened, middle, notes, covers: unlisted, shared, follow, tuck, forNotes });
  const lead = !side && <button type="button" className="dk-chip" onClick={drawer.show} title={t("desk.side")}><Icon name="list" /><b>{t("desk.side")}</b></button>;
  const icon = (overview && pages?.find((one) => one.id === overview)?.icon) || null;
  const fresh = !mainOut && ((!!thread && !!conversations?.find((one) => one.id === thread)?.unreadReplyId) || latest > resultsSeen(goal.id));
  const last = state.last && !benchOfPair(state.last, rows.filter((one) => !one.archived)) ? state.last : null;
  return (
    <ThreadContext value={mainThread}>
      <GoalBar bar={bar} name={goal.name} icon={icon} hue={goal.hue} bench={out ? out.name || t("thing.desk") : null} called={called} onSave={(name) => { if (pair) benchActs.save(name, pair); }}>
        {!onOverview && <NextNow goal={goal} />}
      </GoalBar>
      <FolderFrame name={goal.name} host={side} drawer={drawer} part="side" orders={own.orders} cards={own.card}
        side={<GoalSide opened={opened} own={own} chats={chats} tuck={tuck} fresh={fresh} settings={settings} onOverview={toOverview} onAll={onAll} />}>
        <LibraryMissing notes={notes} />
        <div className="nt-scroll">
          <div ref={sized} className="dk">
            {onOverview ? (
              <Overview opened={opened} words={main?.words ?? ""} refresh={refresh} overview={overview} icon={icon} failed={failed}
                problem={problem} start={lead} status={own.status} work={{ last, benches: rows, acts: benchActs, onLast: () => apply((was) => laid(was, was.last ?? [], there)), onBench: openBench }} />
            ) : <>
              {own.status}
              <MiddleSheets opened={opened} middle={middle} shareKey={middleScope(goal.id, out?.id)} where={where} notes={notes} covers={covers} hiddenPages={hidden} shared={shared} flash={flash} width={width}
                lead={lead} near={all.filter((one) => halfOf(state, one) === null)} chat={chat} chatOn={chatOn} foot={setAskSlot} go={go} follow={follow} onReplaced={onReplaced} forNotes={forNotes} />
            </>}
          </div>
        </div>
      </FolderFrame>
      {dialogs}
    </ThreadContext>
  );
}
