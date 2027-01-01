/** The headings of the open page (docs/design/notes-interaction.md §4.5): read from the page as it is drawn, so a page
 * being written, one Zirma keeps and a goal's note are all read the same way, and a heading out of sight ("only
 * mine") is not listed. Outline.tsx draws them; the page's ··· menu lists them where the page is narrow. */

export interface Heading {
  words: string;
  /** How deep it stands on this page, 1 to 3: a page that starts at `##` starts at 1 all the same. */
  level: number;
  dom: HTMLElement;
}

const HEADINGS = ".nt-doc > :is(h2, h3, h4), .nt-kept-body h2";
/** Fewer headings than this, or a page not much longer than what is in sight, needs no list. */
const FEWEST = 3, SCREENS = 1.5;
/** A heading is being read once it is this near the top of the page; one gone to stands a little higher. */
const READ_AT = 64, LAND_AT = 24;
const DEEPEST = 3;

/** The levels the page uses, counted from 1 without gaps. */
export function depths(levels: readonly number[]): number[] {
  const used = [...new Set(levels)].sort((a, b) => a - b);
  return levels.map((level) => Math.min(DEEPEST, used.indexOf(level) + 1));
}

/** Which heading is being read: the last one that has come to the top (`tops`: how far each is below it). At the end of
 * the page the last one, which may never get there. -1 before the first. */
export function reading(tops: readonly number[], atEnd: boolean): number {
  return atEnd ? tops.length - 1 : tops.findLastIndex((top) => top <= READ_AT);
}

/** The lines that stand for `levels` in `room` pixels: down to which level, and how far apart. They take at most three
 * fifths of it; when they would stand too close, the lowest levels go first. */
export function linesIn(levels: readonly number[], room: number): { deepest: number; gap: number } {
  const most = room * .6;
  const upTo = (deepest: number) => levels.filter((level) => level <= deepest).length;
  let deepest = DEEPEST;
  while (deepest > 1 && upTo(deepest) * 6 > most) deepest--;
  return { deepest, gap: Math.min(10, Math.max(3, Math.floor(most / Math.max(1, upTo(deepest))))) };
}

/** What the page's words scroll in. */
export const scrollerOf = (words: HTMLElement | null): HTMLElement | null => words?.closest<HTMLElement>(".nt-scroll") ?? null;

/** The page's headings, or none when it has too few or is too short to need them. */
export function headingsIn(scroller: HTMLElement | null): Heading[] {
  if (!scroller || scroller.scrollHeight <= scroller.clientHeight * SCREENS) return [];
  const drawn = [...scroller.querySelectorAll<HTMLElement>(HEADINGS)]
    .map((dom) => ({ dom, words: dom.textContent.replace(/\s+/g, " ").trim() }))
    .filter((one) => one.words && one.dom.getClientRects().length > 0);
  if (drawn.length < FEWEST) return [];
  const levels = depths(drawn.map(({ dom }) => Number(dom.dataset.level ?? 1)));
  return drawn.map((one, index) => ({ ...one, level: levels[index] }));
}

const below = (scroller: HTMLElement, dom: HTMLElement) => dom.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

/** The heading being read in `scroller` now, as `reading` says. */
export function readingIn(scroller: HTMLElement, headings: readonly Heading[]): number {
  return reading(headings.map(({ dom }) => below(scroller, dom)), scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2);
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A block lit for a moment, so the eye finds what was gone to. Animated from here, not by a class: the editor takes a
 * class put on a block of its own for a change and draws the block again without it, so it never showed. */
export function flash(dom: HTMLElement): void {
  const lit = { backgroundColor: "color-mix(in oklch, var(--alf) 22%, transparent)", borderRadius: "6px" };
  const last = still() ? lit : { ...lit, backgroundColor: "transparent" };
  dom.animate([lit, { ...lit, offset: .3 }, last], { id: "flash", duration: 2200, easing: "ease-out" });
}

/** Goes to a heading: it comes to the top of the page and is lit. The cursor stays where it is. */
export function goToHeading(scroller: HTMLElement, { dom }: Heading): void {
  scroller.scrollTo({ top: scroller.scrollTop + below(scroller, dom) - LAND_AT, behavior: still() ? "auto" : "smooth" });
  flash(dom);
}
