/** A day opened from its sheet on the notes' first page: the sheet grows into the page, and the page goes back into the
 * sheet (docs/design/notes-jots.md §2). What scrolls is cut to the sheet's shape and let out to its own, and nothing in it
 * is laid out again. On the way back the page is a picture of itself over the first page, which is there already. With
 * less motion asked for, one is there and then the other. */
import { flushSync } from "react-dom";
import type { Turn } from "./useOpenPage.ts";

const GROW_MS = 400, SHRINK_MS = 300, EASE = "cubic-bezier(.23, 1, .32, 1)";

/** The sheet, as Today.tsx draws it. */
const SHEET = ".nt-today";
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** `sheet` as a cut in `scroller`. */
function cut(sheet: DOMRect, scroller: Element): string {
  const all = scroller.getBoundingClientRect();
  return `inset(${sheet.top - all.top}px ${all.right - sheet.right}px ${all.bottom - sheet.bottom}px ${sheet.left - all.left}px round 14px)`;
}
const WHOLE = "inset(0 round 0)";

/** From the sheet to its day. The day is drawn when this returns, the cursor in it: the press is still going on. */
export const growing: Turn = (go) => {
  const sheet = document.querySelector(SHEET)?.getBoundingClientRect();
  flushSync(go);
  const page = document.querySelector(".nt-day-title")?.closest(".nt-scroll");
  if (!sheet || !page || still()) return;
  page.animate([{ clipPath: cut(sheet, page), backgroundColor: "var(--raise)" }, { clipPath: WHOLE }], { id: "nt-today", duration: GROW_MS, easing: EASE });
};

/** From the day back to its sheet. */
export const shrinking: Turn = (go) => {
  const page = document.querySelector(".nt-day-title")?.closest<HTMLElement>(".nt-scroll");
  const picture = page && !still() ? page.cloneNode(true) as HTMLElement : null;
  const top = page?.scrollTop ?? 0;
  flushSync(go);
  const sheet = document.querySelector(SHEET), scroller = sheet?.closest<HTMLElement>(".nt-scroll");
  if (!picture || !sheet || !scroller) return;
  picture.inert = true;
  picture.setAttribute("aria-hidden", "true");
  picture.classList.add("nt-going");
  Object.assign(picture.style, { top: `${scroller.offsetTop}px`, left: `${scroller.offsetLeft}px`, width: `${scroller.offsetWidth}px`, height: `${scroller.offsetHeight}px` });
  scroller.after(picture);
  picture.scrollTop = top;
  const gone = () => picture.remove();
  picture.animate([{ clipPath: WHOLE, opacity: 1 }, { opacity: 1, offset: .5 }, { clipPath: cut(sheet.getBoundingClientRect(), scroller), opacity: 0 }], { duration: SHRINK_MS, easing: EASE })
    .finished.then(gone, gone);
};
