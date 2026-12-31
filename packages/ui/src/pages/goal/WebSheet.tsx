/** A web page in the middle of an open goal (docs/design/desk.md §17.5; dev-terminal-browser.md §5). In the Mac app it is
 * in a browser pane of its own (webPanes.ts), laid over the place this keeps for it, with a bar over it: back, the
 * address, reload, "Open in your browser", and, for a page that is not the goal's, "Keep in this folder", which keeps the page
 * that shows. What is typed over the address is an address, or words to search the web for (address.ts). Without panes (another device,
 * an older app) it is a card: the page's name, its address and "Open in your browser". In use, the ask bar is at its foot.
 *
 * The middle remembers where the page was browsed to (middle.ts `browsed`), for the side to name it by and for when the app is
 * opened anew; until then its pane is where it was left. Zirma reads the page only for a site the user let it read in this
 * goal: the eye in the bar at its foot says so (WebEye.tsx), and the goal's file keeps it (`reads:`).
 *
 * Opened by "Browser" it is blank at first (`BlankSheet`): the same bar, with the cursor in it. */
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import type { BrowserPane, BrowserPaneState } from "../../desktop.ts";
import { t } from "../../i18n/index.ts";
import { useBrowserPlace } from "../../shell/browserPlace.ts";
import { Icon } from "../../shell/icons.tsx";
import { addressTyped } from "./address.ts";
import { hostOf } from "./where.ts";
import { sheetFrame, type SheetPlace } from "./sheetFrame.ts";

export function WebSheet({ pane, url, title, sheet, foot, onKeep, onBrowsed, start, end }: {
  /** Its own browser pane; undefined where there are none. */
  pane: BrowserPane | undefined;
  /** Where the page is now: where it was browsed to, else where it was taken out. */
  url: string;
  /** Its title as last seen, or the name it was taken out with. */
  title: string;
  /** Where it stands in the middle. */
  sheet: SheetPlace;
  /** In use: where the ask bar goes, at its foot. */
  foot?: (place: HTMLDivElement | null) => void;
  /** Makes the page that shows the goal's; absent when it is. */
  onKeep?(): void;
  onBrowsed(url: string, title: string): void;
  /** The middle's own buttons in this bar (MiddleSheets.tsx): before the rest where it stands at the left, after the rest where
   * it stands at the right. */
  start?: ReactNode; end?: ReactNode;
}) {
  const place = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<BrowserPaneState | null>(null);
  const [draft, setDraft] = useState(url);
  const editing = useRef(false);
  const now = useRef({ url, onBrowsed, onUse: sheet.onUse });
  now.current = { url, onBrowsed, onUse: sheet.onUse };

  // Listening before the pane is laid (`useBrowserPlace` below), so that what it says as it is shown is heard.
  useLayoutEffect(() => {
    if (!pane) return;
    let sent = false;
    const unhear = pane.onState((next) => {
      setState(next);
      if (!next.url) {
        // Not opened since the app was: it goes where the middle last had it.
        if (!sent) { sent = true; pane.go(now.current.url); }
        return;
      }
      if (!editing.current) setDraft(next.url);
      if (!next.error) now.current.onBrowsed(next.url, next.title);
    });
    const unpress = pane.onPress(() => now.current.onUse());
    return () => { unhear(); unpress(); };
  }, [pane]);
  useBrowserPlace(pane, place);

  const go = (address: string) => { editing.current = false; pane?.go(address); };
  const open = state?.url || url;

  return (
    <div className="dk-sheet dk-web" {...sheetFrame(sheet)}>
      <div className="dk-web-bar">
        {start}
        {pane
          ? <>
            <button type="button" className="nt-ib" disabled={!state?.canGoBack} onClick={() => pane.back()} aria-label={t("browser.back")} title={t("browser.back")}><Icon name="back" /></button>
            <Address draft={draft} onDraft={(said) => { editing.current = true; setDraft(said); }} onGo={go} onLeave={() => { editing.current = false; }} loading={state?.loading} />
            <button type="button" className="nt-ib" disabled={!state?.url} onClick={() => pane.reload()} aria-label={t("browser.reload")} title={t("browser.reload")}><Icon name="again" /></button>
          </>
          : <span className="dk-web-name"><Icon name="globe" /><b>{title || hostOf(url)}</b></span>}
        {onKeep && <button type="button" className="nt-ib" onClick={onKeep} aria-label={t("theme.keep")} title={t("theme.keep")}><Icon name="plus" /></button>}
        <a className="nt-ib" href={open} target="_blank" rel="noopener noreferrer" aria-label={t("desk.web.out")} title={t("desk.web.out")}><Icon name="out" /></a>
        {end}
      </div>
      {state?.error && <p className="problem small dk-web-note" role="alert">{t("browser.failed", { error: state.error })}</p>}
      <div className="dk-web-place" ref={place}>
        {!pane && (
          <div className="dk-web-card">
            <Icon name="globe" />
            <b>{title || hostOf(url)}</b>
            <small>{open}</small>
            <a className="nt-btn" href={open} target="_blank" rel="noopener noreferrer">{t("desk.web.out")}</a>
            <p className="quiet small">{t("desk.web.mac")}</p>
          </div>
        )}
      </div>
      <div className="dk-ask" ref={foot} />
    </div>
  );
}

/** A blank page of the browser, for an address or a search: it takes the cursor, and what is typed opens in its place. The ask
 * bar stays with what it was asked of, so nothing is said about this page before there is one. */
export function BlankSheet({ sheet, foot, start, end, onGo }: Pick<Parameters<typeof WebSheet>[0], "sheet" | "foot" | "start" | "end"> & { onGo(address: string): void }) {
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // Laid out before the card it was chosen in gives the cursor back to its button.
  useLayoutEffect(() => { requestAnimationFrame(() => field.current?.focus()); }, []);
  return (
    <div className="dk-sheet dk-web" {...sheetFrame(sheet)}>
      <div className="dk-web-bar">
        {start}
        <button type="button" className="nt-ib" disabled aria-label={t("browser.back")}><Icon name="back" /></button>
        <Address field={field} draft={draft} onDraft={setDraft} onGo={onGo} />
        <button type="button" className="nt-ib" disabled aria-label={t("browser.reload")}><Icon name="again" /></button>
        {end}
      </div>
      <div className="dk-web-place" />
      <div className="dk-ask" ref={foot} />
    </div>
  );
}

/** The address, to type over. */
function Address({ field, draft, onDraft, onGo, onLeave, loading }: { field?: Ref<HTMLInputElement>; draft: string; onDraft(said: string): void; onGo(address: string): void; onLeave?(): void; loading?: boolean }) {
  const go = (event: FormEvent) => { event.preventDefault(); const address = addressTyped(draft); if (address) onGo(address); };
  return (
    <form className="dk-web-at" onSubmit={go}>
      <input ref={field} value={draft} onChange={(event) => onDraft(event.target.value)} onBlur={onLeave} placeholder={t("desk.web.type")}
        aria-label={t("browser.address")} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-loading={loading || undefined} />
    </form>
  );
}
