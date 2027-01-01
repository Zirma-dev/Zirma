/** The headings of a long page at its right edge (docs/design/notes-interaction.md §4.5, prototype/notes-outline-sketch.html).
 * At rest there is nothing. While the page scrolls, or the pointer nears the edge, short lines come up, one a heading,
 * the one being read in Zirma's colour; the pointer resting on them opens the list, and a press goes to the heading.
 * It is not drawn in a narrow page column, where the page's ··· menu lists them (PageMenu.tsx).
 *
 * It stands in the page's scroller, stuck to its top and taking no height (notes.css), so it is beside the scrollbar
 * whatever its width and needs nothing from the pages that draw a note. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { t } from "../../i18n/index.ts";
import { usePressAway } from "../../shell/useMenu.ts";
import { goToHeading, headingsIn, linesIn, readingIn, scrollerOf, type Heading } from "./outline.ts";

/** How near the right edge the pointer brings the lines up, and how long they stay after it or a scroll has gone. */
const NEAR = 72, STAY_MS = 900;
/** The pointer rests this long on the lines before the list opens (one on its way to the scrollbar opens nothing), and
 * may be off the list this long before it shuts. */
const OPEN_MS = 120, SHUT_MS = 220;
/** What moves the page by the user's own hand. */
const OWN_MOVES = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

/** The rows of the list: beside the page, and in the ··· menu's place. A press leaves the cursor in the words. */
export function HeadingRows({ headings, now, onGo }: { headings: readonly Heading[]; now: number; onGo(heading: Heading): void }) {
  return headings.map((heading, index) => (
    <button type="button" key={index} className="nt-outline-row" data-level={heading.level} aria-current={index === now ? "location" : undefined}
      title={heading.words} onMouseDown={(event) => event.preventDefault()} onClick={() => onGo(heading)}>{heading.words}</button>
  ));
}

/** The arrow keys go from row to row, around the ends. */
export function stepRows(event: KeyboardEvent<HTMLElement>): void {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".nt-outline-row")];
  rows.at((rows.indexOf(document.activeElement as HTMLElement) + step) % rows.length)?.focus();
}

/** The list opened at the heading being read, in the middle of what is in sight of it. */
export function useRowInSight(list: RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    const box = open ? list.current : null;
    const row = box?.querySelector<HTMLElement>("[aria-current]");
    if (box && row) box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
  }, [list, open]);
}

/** The page's headings kept as it is written and scrolled: which one is being read, and whether the lines are up. */
function useOutline(words: RefObject<HTMLElement | null>) {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [room, setRoom] = useState(0);
  const [now, setNow] = useState(-1);
  const [up, setUp] = useState(false);
  /** The heading last gone to: the one being read until the user scrolls, though near the page's end it cannot come to
   * the top. */
  const gone = useRef<HTMLElement | null>(null);
  /** Reads the headings again: their words can change without the page's height changing. */
  const again = useRef(() => {});

  useEffect(() => {
    const scroller = scrollerOf(words.current);
    if (!scroller || !words.current) return;
    let found: Heading[] = [], resting = 0, isUp = false;
    const follow = () => {
      const there = found.findIndex((one) => one.dom === gone.current);
      setNow(there >= 0 ? there : readingIn(scroller, found));
    };
    const read = () => {
      found = headingsIn(scroller);
      setHeadings(found);
      setRoom(scroller.clientHeight);
      follow();
    };
    again.current = read;
    const raise = () => {
      clearTimeout(resting);
      resting = 0;
      if (isUp) return;
      isUp = true;
      read();
      setUp(true);
    };
    const rest = () => { if (isUp && !resting) resting = window.setTimeout(() => { resting = 0; isUp = false; setUp(false); }, STAY_MS); };
    let near = false;
    const scrolled = () => { raise(); follow(); if (!near) rest(); };
    const moved = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      near = !event.buttons && scroller.getBoundingClientRect().right - event.clientX < NEAR;
      if (near) raise(); else rest();
    };
    const left = () => { near = false; rest(); };
    // The user went on by themselves; what is done in the list does not count.
    const letGo = (event: Event) => { if (!(event.target instanceof Element && event.target.closest(".nt-outline"))) gone.current = null; };
    const sizes = new ResizeObserver(read);
    sizes.observe(words.current);
    sizes.observe(scroller);
    scroller.addEventListener("scroll", scrolled, { passive: true });
    scroller.addEventListener("pointermove", moved);
    scroller.addEventListener("pointerleave", left);
    for (const kind of OWN_MOVES) scroller.addEventListener(kind, letGo, { passive: true });
    return () => {
      clearTimeout(resting);
      sizes.disconnect();
      scroller.removeEventListener("scroll", scrolled);
      scroller.removeEventListener("pointermove", moved);
      scroller.removeEventListener("pointerleave", left);
      for (const kind of OWN_MOVES) scroller.removeEventListener(kind, letGo);
    };
  }, [words]);

  const go = useCallback((heading: Heading) => {
    const scroller = scrollerOf(words.current);
    if (!scroller) return;
    gone.current = heading.dom;
    goToHeading(scroller, heading);
    setNow(headings.indexOf(heading));
  }, [words, headings]);
  return { headings, room, now, up, go, read: () => again.current() };
}

export function Outline({ words }: { words: RefObject<HTMLElement | null> }) {
  const { headings, room, now, up, go, read } = useOutline(words);
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null), lines = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const waiting = useRef(0), byKey = useRef(false);
  useEffect(() => () => clearTimeout(waiting.current), []);

  const show = (next: boolean) => {
    clearTimeout(waiting.current);
    if (next) read();
    setOpen(next);
  };
  const soon = (next: boolean, ms: number) => { clearTimeout(waiting.current); waiting.current = window.setTimeout(() => show(next), ms); };
  const inList = () => !!list.current?.contains(document.activeElement);
  usePressAway(open, nav, () => { if (inList()) lines.current?.focus(); show(false); });
  useRowInSight(list, open);
  useEffect(() => {
    if (!open || !byKey.current) return;
    byKey.current = false;
    (list.current?.querySelector<HTMLElement>("[aria-current]") ?? list.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [open]);

  if (!headings.length) return null;
  const { deepest, gap } = linesIn(headings.map((one) => one.level), room);
  const drawn = headings.map((one, index) => ({ index, level: one.level })).filter((one) => one.level <= deepest);
  const lit = drawn.findLastIndex((one) => one.index <= now);
  return (
    <nav ref={nav} className="nt-outline" aria-label={t("notes.outline")} data-up={up || undefined} data-open={open || undefined}
      style={{ "--room": `${room}px`, "--gap": `${gap}px` } as CSSProperties}
      onPointerLeave={(event) => { if (event.pointerType !== "touch" && !inList()) soon(false, SHUT_MS); }}
      onBlur={(event) => { if (open && !event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) show(false); }}>
      <button ref={lines} type="button" className="nt-outline-lines" aria-label={t("notes.outline")} aria-expanded={open}
        onPointerEnter={(event) => { if (event.pointerType !== "touch" && !event.buttons) soon(true, OPEN_MS); }}
        onMouseDown={(event) => event.preventDefault()} onClick={(event) => { byKey.current = event.detail === 0; show(true); }}>
        {drawn.map((one, index) => <i key={one.index} data-level={one.level} data-now={index === lit || undefined} />)}
      </button>
      {open && (
        <div ref={list} className="nt-outline-list" onPointerEnter={() => clearTimeout(waiting.current)} onKeyDown={stepRows}>
          <HeadingRows headings={headings} now={now} onGo={go} />
        </div>
      )}
    </nav>
  );
}
