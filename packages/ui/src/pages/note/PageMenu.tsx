/** The open page's ··· menu, top right: a page under it, moving it (into a goal's folder too), its icon, its history, Connect with the pages under it,
 * printing, showing it in Finder (on the Mac the home node runs on), keeping one of Zirma's pages, the editor's help,
 * deleting it. In a narrow page its headings come first (Outline.tsx has them beside a wide one). Its icon, where to move it
 * and the heading to go to are chosen in a menu of their own. A press outside it, or Escape, shuts
 * whichever is open. */
import { useRef, useState, type RefObject } from "react";
import { PAGE_ICONS } from "@zirma/module-notes/types";
import type { NotePage, PageDetail } from "@zirma/module-notes/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { usePressAway } from "../../shell/useMenu.ts";
import { WriteDay } from "./Jots.tsx";
import type { GoalFolder } from "./listed.ts";
import { HeadingRows, stepRows, useRowInSight } from "./Outline.tsx";
import { goToHeading, headingsIn, readingIn, scrollerOf, type Heading } from "./outline.ts";
import { PageGlyph } from "./pageIcons.tsx";

export type PageMenuOpen = "more" | "outline" | "icon" | "move" | "goal" | "day" | null;

/** On the Mac the home node runs on, things can be shown in its Finder. */
const onThisMac = typeof location !== "undefined" && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

export function PageMenu({ menu, setMenu, page, detail, yours, historyOpen, goals, order, words, acts }: {
  menu: PageMenuOpen; setMenu(menu: PageMenuOpen): void;
  page: NotePage | null; detail: PageDetail | null;
  /** The user's pages: where this one can be moved. */
  yours: NotePage[];
  historyOpen: boolean;
  /** The goals this page can be put into (docs/design/workbench.md §3); none for a page that is in one. */
  goals?: readonly GoalFolder[];
  /** How the pages under this one are put in order, when there are several. Beside them on a wide page; where they are
   * one row to swipe (a phone, a narrow window) the choice is here, at the menu's foot (`.nt-menu-order`). */
  order?: { value: string; options: readonly { value: string; label: string }[]; set(value: string): void };
  /** The column the page's words are in: its headings are read from there as the menu opens. */
  words: RefObject<HTMLElement | null>;
  acts: {
    newSub(): void; history(): void; print(): void; reveal(): void; help(): void; remove(): void;
    icon(name: string | null): void; move(parent: string | null): void; adopt(): void;
    /** Connect this page with the pages under it; none without the bar under the page. */
    connect?(): void;
    intoGoal(goal: GoalFolder): void;
    /** On the jots' page: a day to write in, picked by its date. */
    writeDay?(date: string): void;
  };
}) {
  const [filter, setFilter] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  usePressAway(menu !== null, wrap, () => setMenu(null));
  const [outline, setOutline] = useState<{ headings: Heading[]; now: number }>({ headings: [], now: -1 });
  const outlineList = useRef<HTMLDivElement>(null);
  useRowInSight(outlineList, menu === "outline");
  const openMore = () => {
    const scroller = scrollerOf(words.current), headings = headingsIn(scroller);
    setOutline({ headings, now: scroller ? readingIn(scroller, headings) : -1 });
    setMenu("more");
  };
  const goTo = (heading: Heading) => {
    const scroller = scrollerOf(words.current);
    setMenu(null);
    if (scroller) goToHeading(scroller, heading);
  };
  /** The page when it is the user's own (not one Zirma keeps). */
  const mine = page && !page.zirma ? page : null;
  return (
    <div className="nt-menu-wrap" ref={wrap}>
      <button type="button" className="nt-ib" onClick={() => { if (menu === "more") setMenu(null); else openMore(); }} aria-label={t("notes.more")} aria-expanded={menu === "more"}><Icon name="more" /></button>
      {menu === "more" && <div className="nt-menu" role="menu">
        {acts.writeDay && <button type="button" role="menuitem" onClick={() => setMenu("day")}>{t("notes.jots.other")}</button>}
        {outline.headings.length > 0 && <button type="button" role="menuitem" className="nt-menu-outline" onClick={() => setMenu("outline")}>{t("notes.outline")}</button>}
        {mine && <button type="button" role="menuitem" onClick={() => { setMenu(null); acts.newSub(); }}>{t("notes.newSub")}</button>}
        {mine && <button type="button" role="menuitem" onClick={() => { setFilter(""); setMenu("move"); }}>{t("notes.moveTo")}</button>}
        {mine && !!goals?.length && <button type="button" role="menuitem" onClick={() => setMenu("goal")}>{t("notes.thing.into")}</button>}
        {mine?.file && <button type="button" role="menuitem" onClick={() => setMenu("icon")}>{detail?.icon ? t("notes.icon.change") : t("notes.icon.add")}</button>}
        <button type="button" role="menuitem" aria-pressed={historyOpen} onClick={() => { setMenu(null); acts.history(); }}>{t("notes.history")}</button>
        {mine?.file && acts.connect && <button type="button" role="menuitem" onClick={() => { setMenu(null); acts.connect!(); }}>{t("notes.connect.withKids")}</button>}
        {page?.file && <button type="button" role="menuitem" onClick={() => { setMenu(null); acts.print(); }}>{t("notes.print")}</button>}
        {onThisMac && <button type="button" role="menuitem" onClick={() => { setMenu(null); acts.reveal(); }}>{t("notes.reveal")}</button>}
        {page?.zirma && page.file && <button type="button" role="menuitem" onClick={acts.adopt}>{t("notes.kept.adopt")}</button>}
        {mine && <button type="button" role="menuitem" onClick={() => { setMenu(null); acts.help(); }}>{t("notes.help.open")}</button>}
        {page?.file !== false && page && <button type="button" role="menuitem" className="nt-bad" onClick={acts.remove}>{t("notes.delete")}</button>}
        {order && <div className="nt-menu-order">
          <p>{t("notes.order.kids")}</p>
          {order.options.map((one) => (
            <button type="button" key={one.value} role="menuitemradio" aria-checked={one.value === order.value} onClick={() => { setMenu(null); order.set(one.value); }}>
              <span>{one.label}</span>{one.value === order.value && <Icon name="check" />}
            </button>
          ))}
        </div>}
      </div>}
      {menu === "day" && acts.writeDay && <WriteDay onDay={(date) => { setMenu(null); acts.writeDay!(date); }} />}
      {menu === "outline" && (
        <div ref={outlineList} className="nt-menu nt-outline-menu" role="group" aria-label={t("notes.outline")} onKeyDown={stepRows}>
          <HeadingRows headings={outline.headings} now={outline.now} onGo={goTo} />
        </div>
      )}
      {menu === "icon" && detail && (
        <div className="nt-menu nt-icons" role="menu" aria-label={t("notes.icon.change")}>
          {PAGE_ICONS.map((name) => <button type="button" key={name} role="menuitemradio" aria-checked={detail.icon === name} aria-label={name} title={name} onClick={() => acts.icon(name)}><PageGlyph name={name} size={18} /></button>)}
          {detail.icon && <button type="button" className="nt-icons-off" onClick={() => acts.icon(null)}>{t("notes.icon.remove")}</button>}
        </div>
      )}
      {menu === "goal" && goals && (
        <div className="nt-menu nt-move" role="menu" aria-label={t("notes.thing.into")}>
          <div className="nt-move-list">
            {goals.map((one) => <button type="button" key={one.id} role="menuitem" onClick={() => acts.intoGoal(one)}><Icon name="folder" /><span>{one.name}</span></button>)}
          </div>
        </div>
      )}
      {menu === "move" && page && (
        <div className="nt-menu nt-move" role="dialog" aria-label={t("notes.moveTo")}>
          <input autoFocus value={filter} placeholder={t("notes.moveFilter")} aria-label={t("notes.moveFilter")} onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") setMenu(null); }} />
          <div className="nt-move-list">
            {page.parent !== null && !filter && <button type="button" onClick={() => acts.move(null)}><Icon name="home" /><span>{t("notes.moveTop")}</span></button>}
            {yours.filter((one) => one.id !== page.id && !one.id.startsWith(`${page.id}/`) && one.id !== page.parent && one.id.toLowerCase().includes(filter.trim().toLowerCase()))
              .sort((a, b) => a.id.localeCompare(b.id)).slice(0, 50).map((one) => (
                <button type="button" key={one.id} onClick={() => acts.move(one.id)}><PageGlyph name={one.icon} /><span>{one.id}</span></button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
