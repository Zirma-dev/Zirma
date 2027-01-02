/** Which sides of something that scrolls go on past its edge, so that its styles can fade that side and what the edge cuts
 * reads as more to scroll to. */
import { useEffect, useState, type RefObject } from "react";

export type MoreSides = "start" | "end" | "both" | null;

/** `start`, `end`, `both`, or null while everything is in sight: of a row that scrolls sideways, or with `down` of a list
 * that scrolls down. Read again when it is scrolled, when it or one of its `items` changes size (the window, the
 * language), and when there are more or fewer of them. */
export function useMoreSides(box: RefObject<HTMLElement | null>, items: number, down = false): MoreSides {
  const [more, setMore] = useState<MoreSides>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const read = () => {
      const [at, shown, all] = down ? [element.scrollTop, element.clientHeight, element.scrollHeight] : [element.scrollLeft, element.clientWidth, element.scrollWidth];
      const start = at > 1, end = at + shown < all - 1;
      setMore(start && end ? "both" : start ? "start" : end ? "end" : null);
    };
    read();
    element.addEventListener("scroll", read, { passive: true });
    const sizes = new ResizeObserver(read);
    sizes.observe(element);
    for (const item of element.children) sizes.observe(item);
    return () => { element.removeEventListener("scroll", read); sizes.disconnect(); };
  }, [box, items, down]);
  return more;
}
