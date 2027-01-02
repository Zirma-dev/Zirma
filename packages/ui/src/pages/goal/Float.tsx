/** A small card beside the button that opened it (a row's ···, a group's ＋, "Put beside"): over the whole window, not
 * inside the side it was opened from, and always inside the window. A press elsewhere, a scroll or Esc shuts it, and gives
 * the cursor back to where it was: the button, or the page being written when pressing the button left it there; ↑ ↓ go
 * through what it lists. */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../../shell/icons.tsx";
import { focusNear, heldCursor } from "../../shell/inPlace.ts";
import { usePressAway } from "../../shell/useMenu.ts";
import { arrowStep } from "./arrows.ts";

const GAP = 4, EDGE = 8;

export function Float({ by, under = by, label, role = "menu", className = "", onClose, children }: {
  /** The button that opened it: pressed again, it shuts it itself. */
  by: HTMLElement;
  /** What it stands under, when that is more than the button. */
  under?: HTMLElement;
  label: string;
  role?: "menu" | "dialog";
  className?: string;
  onClose(): void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const card = box.current!;
    const lay = () => {
      const at = under.getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = card;
      const below = at.bottom + GAP, over = at.top - GAP - height;
      setPlace({
        left: Math.max(EDGE, Math.min(at.left, window.innerWidth - width - EDGE)),
        top: below + height + EDGE <= window.innerHeight || over < EDGE ? Math.max(EDGE, Math.min(below, window.innerHeight - height - EDGE)) : over,
      });
    };
    lay();
    // What it lists may change while it is open.
    const watcher = new ResizeObserver(lay);
    watcher.observe(card);
    const giveBack = heldCursor();
    return () => {
      watcher.disconnect();
      const { activeElement } = document;
      if (activeElement instanceof HTMLElement && card.contains(activeElement)) activeElement.blur();
      giveBack();
      if (document.activeElement === document.body) focusNear(by);
    };
  }, [by, under]);
  // It takes the cursor once it is placed: before that it is not drawn, and cannot have it. Not in a field on a touch screen,
  // where the keyboard would come up over what it lists.
  const placed = place !== null;
  useLayoutEffect(() => {
    if (placed) box.current!.querySelector<HTMLElement>(matchMedia("(pointer: coarse)").matches ? "button" : "input, button")?.focus({ preventScroll: true });
  }, [placed]);
  usePressAway(true, (pressed) => !!box.current?.contains(pressed) || by.contains(pressed), onClose, { scroll: true });
  return createPortal(
    <div ref={box} className={`gl-float ${className}`} role={role} aria-label={label} onKeyDown={(event) => arrowStep(event, "input, button:not(:disabled)")}
      style={place ?? { left: 0, top: 0, visibility: "hidden" }}>{children}</div>,
    document.body,
  );
}

export interface Act { icon?: IconName; name: string; run(): void }
/** What can be done with one item, listed beside its button; under `to`, what it can go to. */
export function ActMenu({ by, label, acts, to, onClose }: { by: HTMLElement; label: string; acts: readonly Act[]; to?: { label: string; acts: readonly Act[] }; onClose(): void }) {
  const row = ({ icon, name, run }: Act) => <button type="button" role="menuitem" key={name} onClick={() => { onClose(); run(); }}>{icon && <Icon name={icon} />}<span>{name}</span></button>;
  return (
    <Float by={by} label={label} className="gl-menu" onClose={onClose}>
      {acts.map(row)}
      {!!to?.acts.length && <p>{to.label}</p>}
      {to?.acts.map(row)}
    </Float>
  );
}
