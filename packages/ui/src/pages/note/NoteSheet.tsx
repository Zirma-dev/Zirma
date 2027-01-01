/** One page as it is drawn (useNoteSheet.ts holds what it is and does): the row of controls above it, the page itself
 * (its icon, its title, the pages under it, what is said at its top, its words in the editor, what is at its foot),
 * its history beside it, and the cards that come up over it. The notes page puts these where they go (Notes.tsx). */
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { chatOf } from "@zirma/protocol";
import type { Suggestion } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import type { PageHeadSlots } from "../../shell/page.ts";
import { jumpToTalks } from "../../shell/pageTalks.ts";
import { Pop } from "../../shell/Pop.tsx";
import { ReadFailed } from "../../shell/ReadFailed.tsx";
import { Select } from "../../shell/Select.tsx";
import { BatchCard, BatchLineOf } from "./Batch.tsx";
import { CheatSheet } from "./CheatSheet.tsx";
import { HistoryPanel } from "./History.tsx";
import { DayTitle, JotsContents, WriteToday } from "./Jots.tsx";
import { KeptView } from "./KeptView.tsx";
import { LinkPick } from "./LinkPick.tsx";
import { NoteEditor } from "./NoteEditor.tsx";
import { linkTarget } from "./notesModel.ts";
import { OfferCard } from "./OfferCard.tsx";
import { useNoteOps } from "./ops.ts";
import { Outline } from "./Outline.tsx";
import { PageFoot } from "./PageFoot.tsx";
import { PageGlyph } from "./pageIcons.tsx";
import { PageMenu } from "./PageMenu.tsx";
import { SaveBanner } from "./SaveBanner.tsx";
import { SquareMenu } from "./SquareMenu.tsx";
import { StartPage } from "./StartPage.tsx";
import { SlideCard, StudyBar } from "./Study.tsx";
import { NORMAL_TEXT_WIDTH, TextWidthBar } from "./TextWidth.tsx";
import { TidyLine, worthTidying } from "./Tidy.tsx";
import type { TopLine } from "./tidying.ts";
import type { Sheet } from "./useNoteSheet.ts";

/** The reading width the user chose for a page's words (TextWidth.tsx), for the element the page is drawn in: the
 * path, buttons and title span the page; the words keep this width. */
export const sheetWidth = (sheet: Sheet) => ({ "--nt-text": `${sheet.textWidth ?? NORMAL_TEXT_WIDTH}px` }) as CSSProperties;

/** The pages above the open one, each a step to it: the page's own name is its title just below. */
function Crumbs({ sheet }: { sheet: Sheet }) {
  const { crumbs, open } = sheet;
  return (
    <div className="nt-crumbs">
      {crumbs.map(({ id, name }, i) => (
        <span key={id} className="nt-crumb">{i > 0 && <span className="nt-sl">/</span>}<button type="button" onClick={() => void open.openPage(id)}>{id === null ? <Icon name="desk" /> : <PageGlyph name={sheet.iconOf(id)} size={14} />}<span>{name}</span></button></span>
      ))}
    </div>
  );
}

/** The way down to the conversations about this page, when it has any. */
function TalksJump({ sheet }: { sheet: Sheet }) {
  const { talks } = sheet;
  return talks && <button type="button" className="nt-jump" onClick={jumpToTalks}>{t("notes.talks.jump", { n: talks.list.length })}<Icon name="down" /></button>;
}

/** The page's row of controls, up top: in a row of its own, or on a phone in the page's head (`head`: the drawer and
 * up before Notes, the menu after its arrows at the right edge; the path and the jump to the talks then go above the
 * title, in the page). `lead` stands before everything: the way to the tree where it is a drawer. `tools` stand before
 * the menu: a goal's own buttons. */
export function SheetTop({ sheet, head, lead, tools }: { sheet: Sheet; head?: PageHeadSlots | null; lead?: ReactNode; tools?: ReactNode }) {
  const { notes, tell } = useNoteOps();
  const { open, page, yours, line, connect, menu, setMenu, acts, ordering, above, backLabel } = sheet;
  const { at, detail, save, history } = open;
  const backButton = at && backLabel !== null && <button type="button" className="nt-ib nt-back" onClick={() => void open.openPage(above, undefined, sheet.turnUp)} aria-label={backLabel} title={backLabel}><Icon name="up" /></button>;
  const saving = at && <span className="nt-status" aria-live="polite">{save.kind === "saving" ? t("notes.saving") : ""}</span>;
  // A day with no page yet has nothing to be done with but to be written.
  const pageMenu = at && !sheet.jots.unmade && <PageMenu menu={menu} setMenu={setMenu} page={page} detail={detail} yours={yours} historyOpen={history.open}
    goals={sheet.goals} order={ordering} words={sheet.textColumn} days={sheet.jots.contents ? sheet.jots : undefined} acts={{
    newSub: () => { if (page) void sheet.makes.newPage(page.id); },
    history: history.toggle,
    connect: line && page && connect ? () => connect.startWith(page.id) : undefined,
    print: () => requestAnimationFrame(() => window.print()),
    reveal: () => { const reveal = () => notes.reveal(at ?? undefined).catch((error: unknown) => tell.failed(error, { retry: reveal })); void reveal(); },
    adopt: () => void acts.adopt(), help: () => sheet.setHelp(true), remove: () => void acts.remove(),
    icon: (name) => void acts.setIcon(name), move: (parent) => void acts.move(parent), intoGoal: (to) => void acts.intoGoal(to),
  }} />;
  if (head) return <>
    {createPortal(<>{lead}{backButton}</>, head.start)}
    {createPortal(<>{saving}{pageMenu}</>, head.end)}
  </>;
  return (
    <div className="nt-top"><div className="nt-top-in">
      {lead}
      {backButton}
      <Crumbs sheet={sheet} />
      {saving}
      <TalksJump sheet={sheet} />
      {tools}
      {pageMenu}
    </div></div>
  );
}

/** Under the title of a page in a goal's folder, opened here by its address: whose it is, and the way there. */
function GoalLine({ sheet, goal }: { sheet: Sheet; goal: NonNullable<Sheet["goal"]> }) {
  const go = () => void sheet.open.saved().then((ok) => { if (ok) goal.open(); });
  return (
    <p className="nt-meta nt-desk-of">
      <Icon name={goal.cover ? "gauge" : "folder"} /><span>{t(goal.cover ? "notes.desk.of" : "notes.thing.of", { name: goal.name })}</span>
      <button type="button" className="link" onClick={go}>{t(goal.cover ? "notes.desk.go" : "notes.thing.go")}</button>
    </p>
  );
}

/** The one line at the top of the open page (tidying.ts `topLine` says which), with what each kind can do. */
function TopLineOf({ sheet, at, shown }: { sheet: Sheet; at: string; shown: TopLine }) {
  const { snapshot, starters, tidying, tidyActs, put, decisions, makes, sayAbout } = sheet;
  const { tidy, starting } = tidying;
  switch (shown.kind) {
    case "running": return <TidyLine kind="running" merging={shown.merging} explaining={shown.explaining}
      onStop={() => { if (tidy) void tidyActs.stopTidy(tidy); else if (starting?.id) void tidyActs.stopStarting(starting.id); }} />;
    case "done": { const done = shown.tidy; return <TidyLine kind="done" state={done} onOriginal={() => { if (done.entry) void tidyActs.showOriginal(done.entry); }} onUndo={() => void tidyActs.settleTidy("note.tidy_undo", done)} onClose={() => tidyActs.closeTidy(done.id)} />; }
    case "held": { const held = shown.tidy; return <TidyLine kind="held" altered={held.altered} sourceProblem={held.sourceProblem || held.mode === "explain"} onDecline={() => tidyActs.closeTidy(held.id)} onApply={() => void tidyActs.settleTidy("note.tidy_apply", held)}
      onLook={() => tidyActs.showHeld(held.id)} />; }
    case "failed": { const failed = shown.tidy; return <TidyLine kind="failed" onAgain={() => void tidyActs.tidyNow()} onClose={() => tidyActs.closeTidy(failed.id)} />; }
    case "note": return <TidyLine kind="note" text={shown.text} onClose={() => tidying.setNote(null)} />;
    case "drafted": { const drafted = shown.put; return <TidyLine kind="drafted" onUndo={() => void put.undoPut(drafted)} onClose={() => put.setPutFor(null)} />; }
    case "put": { const answer = shown.put, words = answer.text; return <TidyLine kind="put" added={answer.added} busy={!!starting}
      onMerge={words === undefined ? undefined : () => { put.setPutFor(null); void tidyActs.tidyNow({ chars: [...words].length, link: false, added: words }); }}
      onRetidy={() => { put.setPutFor(null); void tidyActs.tidyNow({ chars: 0, link: false }); }}
      onUndo={() => void put.undoPut(answer)} onClose={() => put.setPutFor(null)} />; }
    case "keep": { const material = shown.material, keep = starters[0] ?? t("notes.drop.keep"); return <TidyLine kind="keep" act={keep} onKeep={() => sayAbout(keep, material)}
      onClose={() => makes.toKeep.drop(at)} />; }
    case "found": { const id = shown.id; return <TidyLine kind="found" n={shown.n} onLook={() => decisions.setFoundAside(null)} onNone={() => void decisions.noOffer(id)} />; }
    case "made": return <TidyLine kind="made" pasted={shown.pasted} onUndo={() => void tidyActs.unmake()} onClose={() => tidying.setMadeFor(null)} />;
    case "offer": return <TidyLine kind="offer" pasted={shown.pasted} first={!snapshot?.tidied} busy={!!starting} onTidy={() => void tidyActs.tidyNow()} onSkip={() => tidying.offer(at, null)} onExplainNew={() => void tidyActs.explainNew()} />;
  }
}

/** The open page: only its own words. For the moment between choosing another page and its words being read, the
 * page before is not shown under the new page's path; a page that could not be read says so where its words would
 * be. `connectBar` is Connect's bar where the tree is folded into a drawer, so Save as a page and Leave are where the
 * conversation is going on. */
export function SheetDoc({ sheet, head, connectBar }: { sheet: Sheet; head?: PageHeadSlots | null; connectBar?: ReactNode }) {
  const { api, tell, op } = useNoteOps();
  const { open, page, pages, line, savedLinks, makes, connect, expand, study, answer, acts, decisions } = sheet;
  const { at, detail, editor, flash, openPage } = open;
  const { fresh, pending } = makes;
  if (!at) return null;
  if (!detail || detail.id !== at) return open.readFailed !== null ? <div className="nt-doc-wrap"><ReadFailed error={open.readFailed} retry={() => void open.readAgain()} /></div> : null;
  const { kids, ordering, choose, startsHere, jots } = sheet;
  // The page's icon, and the name its title says: the jots' page goes by its own in the user's language until it is
  // given another (`nameOf`), which is not a new name for the file.
  const icon = sheet.iconOf(detail.id) ?? detail.icon, name = sheet.nameOf(detail.id);
  const hint = startsHere || (jots.day !== null && sheet.blank);
  // With the buttons in the page's head there is no room there for the pages above this one or the way down to the
  // talks: they stand on a line of their own above the title, when there are any.
  const pathLine = head && (sheet.crumbs.length > 0 || sheet.talks) ? <div className="nt-path"><Crumbs sheet={sheet} /><TalksJump sheet={sheet} /></div> : null;
  return <>
    {/* Under the page's history there is no edge to come up at. */}
    {!open.history.open && <Outline key={`${detail.library}:${open.opening}`} words={sheet.textColumn} />}
    <div className="nt-doc-wrap">
      {pathLine}
      {/* The page's icon stands beside its title (and its name in the tree); a click on it changes it. The pages under
          it follow straight after: part of what the page is, not an appendix at its end. */}
      <div className="nt-head">
        <div className="nt-head-row">
          {icon && (detail.zirma || !detail.icon
            ? <span className="nt-head-icon"><PageGlyph name={icon} size={26} /></span>
            : <button type="button" className="nt-head-icon" onClick={() => sheet.setMenu("icon")} aria-label={t("notes.icon.change")} title={t("notes.icon.change")}><PageGlyph name={icon} size={26} /></button>)}
          {jots.day ? <DayTitle date={jots.day} /> : detail.zirma
            ? <h1 className="nt-title-static">{detail.title}</h1>
            // A title is one line of words, but a long one wraps (a phone is narrow) rather than going out of
            // sight: a field of one row that grows with what is in it, as a to-do's title is (TodoCard.tsx).
            // Enter ends it; a line break pasted in is a space.
            : <textarea ref={sheet.titleField} className="nt-title" value={open.title === detail.title ? name : open.title} rows={1} aria-label={t("notes.title")} placeholder={t("notes.untitled")} maxLength={120}
              onChange={(event) => { const typed = event.target.value.replace(/\s*[\r\n]+\s*/g, " "); fresh.touched.add(detail.id); open.setTitle(typed === name ? detail.title : typed); }} onBlur={() => void acts.rename()}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); (event.target as HTMLTextAreaElement).blur(); } }} />}
          {jots.contents && <WriteToday {...jots} />}
        </div>
        {detail.zirma && !detail.kept && <p className="nt-meta"><Icon name="zirma" />{t("notes.readonly")}</p>}
        {sheet.goal && <GoalLine sheet={sheet} goal={sheet.goal} />}
        {kids.length > 0 && <div className="nt-kids" role="group" aria-label={t("notes.subpages")}>{kids.map((one) => (
          <button type="button" key={one.id} className="nt-kid" onClick={() => void openPage(one.id)}><PageGlyph name={one.icon} size={15} /><span>{one.title}</span></button>
        ))}{ordering && <Select label={t("notes.order.kids")} value={ordering.value} options={ordering.options} onChange={ordering.set}
          className="nt-order" icon={<Icon name="list" />} title={t("notes.order.kids")} />}</div>}
      </div>
      <div ref={sheet.textColumn} className="nt-text">
      <TextWidthBar column={sheet.textColumn} width={sheet.textWidth} onWidth={sheet.setTextWidth} />
      <SaveBanner save={open.save} gone={sheet.gone} title={detail.title} parent={page?.parent ?? null} leave={sheet.leaveLabel}
        onTheirs={(current) => editor.current?.load(current.text, current.fp)} onCopy={(parent, name) => void makes.newPage(parent, editor.current?.markdown(), name)}
        onLeave={() => void openPage(null)} onRetry={() => void editor.current?.flush()} />
      {choose && (
        <div className="nt-banner nt-choose" role="dialog" aria-label={t("notes.choose", { name: choose.name, n: choose.pages.length })}>
          <span>{t("notes.choose", { name: choose.name, n: choose.pages.length })}</span>
          {choose.pages.map((one) => <button type="button" key={one.id} className="nt-btn" onClick={() => { sheet.setChoose(null); sheet.openLink(one.id); }}>{one.id}</button>)}
          <button type="button" className="nt-ib" onClick={() => sheet.setChoose(null)} aria-label={t("common.close")}><Icon name="close" /></button>
        </div>
      )}
      {connectBar}
      {!detail.zirma && sheet.batchHere && <BatchLineOf state={sheet.batchHere} onOpen={(id) => void openPage(id)} />}
      {connect?.status}
      {!detail.zirma && sheet.atTop && <TopLineOf sheet={sheet} at={detail.id} shown={sheet.atTop} />}
      {sheet.placings.map((one) => (
        <div key={one.id} className="nt-sug nt-sug-card nt-sug-move" role="group" aria-label={t("notes.sug.label")}>
          <Icon name="zirma" />
          <p className="nt-sug-fact">{one.under ? t("notes.sug.move", { to: one.under.split("/").pop()! }) : t("notes.sug.moveTop")}</p>
          <div className="nt-tidy-line">
            <p className="nt-sug-why">{one.reason}</p>
            <div className="nt-tidy-acts">
              <button type="button" className="nt-btn" onClick={() => void decisions.decide(one, false)}>{t("notes.sug.no")}</button>
              <button type="button" className="nt-btn nt-pri" onClick={() => void decisions.decide(one, true)}>{t("notes.sug.yes")}</button>
            </div>
          </div>
        </div>
      ))}
      {detail.zirma && detail.kept ? (
        <KeptView detail={detail} onSource={(id, words) => void openPage(id, words)} onReject={(index, words) => void acts.rejectLine(index, words)}
          onAdopt={() => void acts.adopt()} onReturn={() => void acts.giveBack()} onDecide={(one, accept) => void decisions.decide(one, accept)} />
      ) : (!jots.contents || jots.own) && <>
      {!detail.zirma && <StudyBar text={detail.text} onlyMine={study.onlyMine} onToggle={() => study.setOnlyMine(!study.onlyMine)} />}
      <div className={jots.contents ? "nt-study-wrap nt-jots-own" : "nt-study-wrap"} data-only-mine={study.onlyMine || undefined} data-blank={startsHere || undefined} data-hint={hint || undefined}
        style={hint ? { "--nt-hint": JSON.stringify(t("notes.start.hint")) } as CSSProperties : undefined}>
      <NoteEditor key={`${detail.library}:${open.opening}`} detail={detail} readOnly={detail.zirma} handle={editor}
        save={{ onState: open.onSave, onMerged: () => tell.say({ text: t("notes.merged") }) }}
        onEdit={() => { fresh.touched.add(detail.id); answer.edited(); }}
        onBlank={(empty) => sheet.setBlank(empty ? detail.id : null)}
        onError={(message) => tell.say({ text: message })}
        opening={{ focus: sheet.focus, flash: flash?.page === detail.id ? flash.words : null }}
        menu={{
          pages: sheet.linkable, savedLinks, chats: sheet.chats, onFindRelated: sheet.findRelated,
          onSubpage: async () => {
            const made = await op("note.create", { parent: detail.id, title: t("notes.untitled") }).catch((error: unknown) => { tell.failed(error); return null; });
            if (!made?.id) return null;
            expand(detail.id);
            return made.id;
          },
        }}
        input={{
          paste: pending.current?.page === detail.id ? pending.current.text : null,
          onPasted: (text) => { pending.current = null; sheet.tidying.offer(detail.id, worthTidying(text)); },
          onAdded: study.onAdded, onFiled: study.onFiled,
          onBatch: detail.zirma ? undefined : (files) => void files.then((all) => sheet.batch.open({ parent: detail.id, files: all })),
        }}
        ask={{ asked: sheet.askingHere, answer: answer.host, onLetGo: answer.close, ...(line ? { onAsk: answer.ask, onAskPage: () => line.focus() } : {}) }}
        zirma={{ lit: sheet.pointed, onMark: sheet.onMark, ...(detail.zirma ? {} : { marks: detail.marks, suggestions: sheet.edits, onDecide: (one: Suggestion, accept: boolean) => void decisions.decide(one, accept) }) }}
        tasks={{
          listed: sheet.listed,
          put: (ref, words) => {
            void api.op("todo.add", { title: words.slice(0, 500), source: { kind: "note", ref, label: detail.title } })
              .then(() => tell.say({ text: t("notes.putInTodo") }), (error: unknown) => tell.failed(error));
          },
        }}
        links={{
          exists: sheet.exists,
          onSource: (target) => void study.onSource(target),
          onSquare: detail.zirma || !line ? undefined : (square, material) => sheet.setSquareAt({ at: square, material }),
          onLink: (target) => {
            const to = linkTarget(target, pages, detail);
            // A heading after the `#`: `[[#heading]]` is this page's own, scrolled to; `[[page#heading]]` opens there.
            if (to.kind === "here") { if (!editor.current?.reveal(to.heading)) tell.say({ text: t("notes.noHeading", { heading: to.heading }) }); }
            else if (to.kind === "open") sheet.openLink(to.id, to.heading ? { heading: to.heading } : undefined);
            else if (to.kind === "choose") sheet.setChoose({ name: to.name, pages: to.pages });
            else if (to.kind === "make") void makes.newPage(null, undefined, to.name);
          },
        }} />
      </div>
      {startsHere && <StartPage starters={sheet.starters} bring={(input) => { fresh.touched.add(detail.id); line!.bring(input); }} onLinks={savedLinks ? () => sheet.setPickingLinks(true) : undefined} />}
      </>}
      {jots.contents && <JotsContents from={jots.lastDay} onOpen={(id) => void openPage(id)} />}
      <PageFoot previous={sheet.previous} next={sheet.next} talks={sheet.talks} mentions={detail.mentions} onOpen={(id) => void openPage(id)} />
      </div>
    </div>
  </>;
}

/** Beside the open page: its history, each change with the way to take it back. */
export function SheetHistory({ sheet }: { sheet: Sheet }) {
  const { open, line, acts, tidyActs } = sheet;
  const { at, history } = open;
  return history.open && at ? <HistoryPanel history={history} onMarkdown={() => void acts.showMarkdown()} onOriginal={(entry) => void tidyActs.showOriginal(entry)} onFlip={(entry) => void acts.flip(entry)}
    onTalk={line ? (conversation, run) => line.open(conversation, run) : undefined} /> : null;
}

/** How to write in a page, on a small card, for a page of the user's own. */
export function SheetHelp({ sheet }: { sheet: Sheet }) {
  return sheet.help && sheet.page && !sheet.page.zirma ? <CheatSheet onClose={() => sheet.setHelp(false)} /> : null;
}

/** The cards that come up over the open page: links to put in it, the ways to ask about a material, a batch of files,
 * a slide a note points to, what Zirma found for the page, and words shown as they are written. */
export function SheetCards({ sheet }: { sheet: Sheet }) {
  const { open, pages, savedLinks, starters, squareAt, batch, study, decisions, text } = sheet;
  const { detail } = open;
  const { found, foundAside } = decisions;
  return <>
    {sheet.pickingLinks && savedLinks && <LinkPick links={savedLinks} title={t("notes.links.title")} onPut={sheet.linksHere} onClose={() => sheet.setPickingLinks(false)} />}
    {squareAt && <SquareMenu at={squareAt.at} material={squareAt.material} starters={chatOf(squareAt.material.ref) ? [t("notes.chat.conclusion"), t("notes.chat.asNote")] : starters} onClose={sheet.closeSquare} onSay={(words) => sheet.sayAbout(words, squareAt.material)} />}
    {batch.list && <BatchCard batch={batch} parentTitle={batch.list.parent ? pages.find((one) => one.id === batch.list!.parent)?.title ?? batch.list.parent : t("notes.import.top")}
      pageTitle={(id) => pages.find((one) => one.id === id)?.title ?? id.split("/").pop()!} />}
    {study.slide && detail && <SlideCard slide={study.slide} page={detail.id} onClose={study.closeSlide} />}
    {found && foundAside?.id !== found.id && <OfferCard key={found.id} things={found.things} steps={found.steps} titleOf={decisions.offerTitle}
      onPut={(drop) => void decisions.putOffer(found.id, drop)} onNone={() => void decisions.noOffer(found.id)} onClose={() => decisions.setFoundAside({ id: found.id, decided: false })} />}
    {text && (
      <Pop onClose={() => sheet.setText(null)}>
        <div className="nt-sheet" role="dialog" aria-label={text.path}>
          <div className="nt-history-head"><code>{text.path}</code><button type="button" className="nt-ib" onClick={() => sheet.setText(null)} aria-label={t("common.close")}><Icon name="close" /></button></div>
          <pre>{text.text}</pre>
        </div>
      </Pop>
    )}
  </>;
}
