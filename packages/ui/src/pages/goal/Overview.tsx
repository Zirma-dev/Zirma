/** A goal's overview (docs/design/desk.md §17.2): only what its side does not already say. The icon and the user's own
 * sentence over two things: where to go back to ("Pick up": what was open last, then the workbenches kept, a picture each,
 * in the order the user drags them to), and what can be done ("Next", NextUp.tsx). Nothing on it is put there or sorted by
 * Zirma, and nothing on it is asked of a model. A question in the bar goes to the main thread, which opens; what is dragged
 * here from elsewhere becomes the goal's, and is in its side. A phone (OnPhone.tsx) has no middle to go back to and no side:
 * there "Pick up" is left out, and the goal's notes and links are under "Next". */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { SENTENCE_MAX, type GoalSummary } from "@zirma/module-goals/types";
import { PAGE_ICONS } from "@zirma/module-notes/types";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { useInPlace } from "../../shell/inPlace.ts";
import { ReadFailed } from "../../shell/ReadFailed.tsx";
import { useAct } from "../../shell/Tell.tsx";
import { PageGlyph } from "../note/pageIcons.tsx";
import type { BenchActs } from "./benchActs.ts";
import type { Bench } from "./benchBook.ts";
import { dropped, edgeOf, heldBench, holdBench, useDropPlaces, type DropProps } from "./drag.ts";
import { ActMenu, Float, type Act } from "./Float.tsx";
import { useGoalOp } from "./goalOp.ts";
import { benchName, itemName, ItemMark } from "./names.tsx";
import { NextUp } from "./NextUp.tsx";
import { isChat, itemFrom, type Pair } from "./middle.ts";
import { isTheirs, type ListsFailed, type OpenGoal } from "./openGoal.ts";
import { Naming } from "./GoalBar.tsx";
import { useZones, Zones } from "./zones.tsx";
import "./overview.css";

/** What there is to go back to in the middle. */
interface Work {
  /** "Last time"; null when there is none, or it is a workbench. */
  last: Pair | null;
  benches: readonly Bench[];
  acts: BenchActs;
  onLast(): void;
  onBench(bench: Bench): void;
}
export function Overview({ opened, words, refresh, overview, icon, work, failed, problem, start, status, children }: {
  opened: OpenGoal;
  /** The user's words that the sentence was made of (types.ts `GoalDetail.words`); empty when it is their own. */
  words: string;
  refresh(): void;
  /** The page of the overview, whose icon is the goal's; null while the folder has none. */
  overview: string | null; icon: string | null;
  /** Null where there is no middle. */
  work: Work | null;
  /** That what the goal has from elsewhere could not be read. */
  failed: ListsFailed;
  /** That the goal itself could not be read, with the way to try again; null while it could. */
  problem: ReactNode;
  /** First on the page: the way to the side, while it is folded away; on a phone, whose folder it is. */
  start: ReactNode;
  status?: ReactNode;
  /** Under "Next": on a phone, its notes and links. */
  children?: ReactNode;
}) {
  const { goal, making } = opened;
  const page = useRef<HTMLDivElement>(null);
  const zones = useZones<"keep">((held) => {
    if (typeof held === "object" && (isChat(held.item) || isTheirs(opened, held.item))) return [];
    return [{ key: "keep", way: "keep", label: t("theme.keep"), icon: "plus", left: 0, top: 0, width: page.current!.offsetWidth, height: page.current!.offsetHeight }];
  });
  return (
    <div ref={page} className="ov">
      {start && <div className="ov-strip">{start}</div>}
      {status}
      <div className="ov-scroll"><div className="ov-in">
        <header className="ov-head"><Face hue={goal.hue} overview={overview} icon={icon} refresh={refresh} /><Sentence goal={goal} />{words && <TheirWords words={words} />}</header>
        {problem}
        {failed && <ReadFailed error={failed.error} retry={failed.again} />}
        {work && <PickUp opened={opened} {...work} />}
        <NextUp goal={goal} />
        {children}
      </div></div>
      <Zones zones={zones} onLet={(event) => void dropped(event, making).then((come) => { if (come.length) opened.keep(come); })} />
    </div>
  );
}

/** The goal's icon: a folder in its colour until the user chooses one of the pages' icons, kept as its overview's. */
function Face({ hue, overview, icon, refresh }: { hue: string; overview: string | null; icon: string | null; refresh(): void }) {
  const api = useClient(), act = useAct();
  const [by, setBy] = useState<HTMLElement | null>(null);
  const choose = act(async (name: string | null) => {
    setBy(null);
    await api.op("note.icon", { id: overview, icon: name });
    // The notes tell of a page changed once in ten minutes (history.ts), and a workbench kept changes this one too.
    refresh();
  });
  return (
    <>
      <button type="button" className="ov-face" data-k={hue} disabled={!overview} aria-haspopup="menu" aria-expanded={!!by} aria-label={t("notes.icon.change")} title={t("notes.icon.change")} onClick={(event) => setBy(by ? null : event.currentTarget)}>
        {icon ? <PageGlyph name={icon} size={24} /> : <Icon name="folder" />}
      </button>
      {by && (
        <Float by={by} label={t("notes.icon.change")} className="gl-icons" onClose={() => setBy(null)}>
          {PAGE_ICONS.map((name) => <button type="button" key={name} role="menuitemradio" aria-checked={icon === name} aria-label={name} title={name} onClick={() => void choose(name)}><PageGlyph name={name} size={18} /></button>)}
          {icon && <button type="button" className="gl-icons-off" role="menuitem" onClick={() => void choose(null)}>{t("notes.icon.remove")}</button>}
        </Float>
      )}
    </>
  );
}

/** What the goal is for, in one line. Pressed, it is written in place. Words that could not be kept are in the
 * field again. */
function Sentence({ goal }: { goal: GoalSummary }) {
  const op = useGoalOp(), act = useAct();
  /** What the field starts with; null while nothing is being written. */
  const [writing, setWriting] = useState<{ text: string; base: string } | null>(null);
  /** Written here, until the goal says it too. */
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => setSaid(null), [goal.sentence]);
  const shown = said ?? goal.sentence;
  const write = act(async (sentence: string, base: string) => {
    setSaid(sentence);
    try { await op("goal.update", { id: goal.id, library: goal.library, base: { sentence: base }, sentence }); } catch (error) { setSaid(null); setWriting({ text: sentence, base }); throw error; }
  });
  if (writing !== null) {
    return <SentenceField starts={writing.text} done={(value) => {
      setWriting(null);
      const next = value?.replace(/\s+/g, " ").trim();
      if (next !== undefined && next !== writing.base && next !== shown) void write(next, writing.base);
    }} />;
  }
  return <h1><button type="button" className="ov-for" data-none={shown ? undefined : ""} title={t("over.for.edit")} onClick={() => setWriting({ text: shown, base: shown })}>{shown || t("over.for")}</button></h1>;
}
function SentenceField({ starts, done }: { starts: string; done(said: string | null): void }) {
  const field = useInPlace<HTMLTextAreaElement>(done);
  return <textarea {...field} className="ov-for" rows={1} defaultValue={starts} maxLength={SENTENCE_MAX} placeholder={t("over.for")} aria-label={t("over.for")} />;
}

/** The user's own words in full, where the line over them is a short one Zirma made of them: folded until pressed. */
function TheirWords({ words }: { words: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ov-words">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{t("over.words")}<Icon name="down" /></button>
      {open && <p>{words}</p>}
    </div>
  );
}

/* ── "Pick up" ── */

function PickUp({ opened, last, benches, acts, onLast, onBench }: Work & { opened: OpenGoal }) {
  const live = benches.filter((one) => !one.archived), away = benches.filter((one) => one.archived);
  const [menu, setMenu] = useState<{ bench: Bench; by: HTMLElement } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const place = useDropPlaces<"before" | "after">();
  if (!last && !benches.length) return null;
  const { info } = opened.pool, { web } = opened.middle;
  const sheets = (bench: Bench) => bench.items.map((entry) => { const item = itemFrom(entry); return { item, name: itemName(entry, item, info) }; });
  const picture = (bench: Bench) => (
    <Picture key={bench.id} opened={opened} sheets={sheets(bench)} name={benchName(bench)} onOpen={() => onBench(bench)}
      naming={naming === bench.id && <Naming called={bench.name} done={(name) => { setNaming(null); if (name && name !== bench.name) acts.rename(bench.id, name); }} />}
      onMenu={(by) => setMenu((was) => (was?.by === by ? null : { bench, by }))} onDrag={bench.archived ? undefined : (event) => holdBench(event, bench.id, benchName(bench))}
      drop={bench.archived ? undefined : place(bench.id, (event) => (heldBench() && heldBench() !== bench.id ? edgeOf(event, true) : null), (_event, edge) => { const held = heldBench(); if (held) acts.move(held, bench.id, edge); })} />
  );
  const rows: Act[] = !menu ? [] : [
    { icon: "write", name: t("bench.rename"), run: () => setNaming(menu.bench.id) },
    ...(menu.bench.archived ? [{ icon: "again" as const, name: t("bench.back"), run: () => acts.restore(menu.bench.id) }] : []),
    { icon: "close", name: t("bench.drop"), run: () => acts.drop(menu.bench.id, benchName(menu.bench)) },
  ];
  return (
    <section className="ov-on" aria-label={t("over.on")}>
      <h2 className="ov-h">{t("over.on")}</h2>
      {(last || !!live.length) && <div className="ov-cards">
        {last && <Picture opened={opened} sheets={last.flatMap((item) => (item ? [{ item, name: info.name(item, web) }] : []))} name={t("over.last")} onOpen={onLast} />}
        {live.map(picture)}
      </div>}
      {!!away.length && <button type="button" className="ov-more-line" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>{t("over.archived", { n: away.length })}</button>}
      {unfolded && !!away.length && <div className="ov-cards">{away.map(picture)}</div>}
      {menu && <ActMenu by={menu.by} label={benchName(menu.bench)} acts={rows} onClose={() => setMenu(null)} />}
    </section>
  );
}

/** What is open there as a small window of the app: one, or two side by side with a half each, by its icon and its name. */
function Picture({ opened, sheets, name, naming, onOpen, onMenu, onDrag, drop }: {
  opened: OpenGoal;
  sheets: readonly { item: string; name: string }[];
  name: string;
  /** Its name being written, in its place. */
  naming?: ReactNode;
  onOpen(): void;
  onMenu?(by: HTMLElement): void;
  onDrag?(event: DragEvent): void;
  drop?: DropProps;
}) {
  const said = `${name}\n${sheets.map((one) => one.name).join(" · ")}`;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right button are more ways to do what its buttons do
    <div className="ov-card" draggable={!!onDrag && !naming} onDragStart={onDrag} onContextMenu={onMenu && ((event) => { event.preventDefault(); onMenu(event.currentTarget); })} {...drop}>
      <button type="button" className="ov-card-main" onClick={onOpen} title={said} aria-label={name}>
        <span className="ov-thumb" aria-hidden="true">{sheets.map(({ item, name: called }) => <i key={item}><ItemMark item={item} info={opened.pool.info} /><span>{called}</span></i>)}</span>
        {!naming && <b>{name}</b>}
      </button>
      {naming}
      {onMenu && !naming && <button type="button" className="nt-ib ov-card-more" aria-haspopup="menu" aria-label={t("desks.more", { name })} title={t("desks.moreShort")} onClick={(event) => onMenu(event.currentTarget)}><Icon name="more" /></button>}
    </div>
  );
}
