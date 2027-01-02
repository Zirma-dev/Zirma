/** What the goals' sides are made of (docs/design/desk.md §17.1). An open goal's (GoalSide.tsx) has the way back above,
 * then rows, two of which hold what is the goal's; the shelf's (ShelfSide.tsx) has the same. The first rows are as large
 * and stand where the pages of the other modes do (`.nav-item`); what is under one is a tree, further in, its rows the
 * notes' own (shell/side-tree.css), as the notes' tree stands among them. What else can be done with a row is at its
 * end while the pointer or the cursor is on it. */
import { useEffect, useRef, type CSSProperties, type DragEventHandler, type ReactNode } from "react";
import { t } from "../../i18n/index.ts";
import { Icon, type IconName } from "../../shell/icons.tsx";
import { useInPlace } from "../../shell/inPlace.ts";
import { useMoreSides } from "../../shell/useMoreSides.ts";
import type { DropProps } from "./drag.ts";
import type { Fold } from "./folds.ts";

/** How near an edge of what scrolls a row still counts as out of sight: the edge fades it (side.css). */
const EDGE = 24;
function bringInto(box: Element | null, row: Element): void {
  if (!box) return;
  const at = row.getBoundingClientRect(), { top, bottom } = box.getBoundingClientRect();
  if (at.top < top + EDGE) box.scrollTop -= top + EDGE - at.top;
  else if (at.bottom > bottom - EDGE) box.scrollTop += at.bottom - (bottom - EDGE);
}

/** An open goal's. All of it shows while the window is high enough; else each group too long for its part of the height
 * scrolls by itself, so the ones under it stay in sight. */
export function Side({ label, back, onBack, end, used, children }: {
  label: string;
  /** What is in use: its row comes into sight when that changes, as soon as there is one. */
  used: string | null;
  /** Where the way back leads. */
  back: string;
  onBack(): void;
  /** Across from it. */
  end?: ReactNode;
  children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null), sought = useRef<string | null>(null), last = useRef<string | null>(null);
  // After every drawing: the row may come later, with the lists, or once the page it is under has unfolded.
  useEffect(() => {
    if (last.current !== used) last.current = sought.current = used;
    const row = sought.current === null ? null : scroll.current?.querySelector(".gl-kids [data-current]");
    if (!row) return;
    sought.current = null;
    bringInto(row.closest(".gl-kids"), row);
    bringInto(scroll.current, row);
  });
  return (
    <nav className="gl-nav" aria-label={label}>
      <div className="gl-up">
        <button type="button" className="side-back gl-back" onClick={onBack} title={back}><Icon name="back" /><span>{back}</span></button>
        {end}
      </div>
      <div className="gl-nav-scroll" data-fits="" ref={scroll}><div className="gl-fits">{children}</div></div>
    </nav>
  );
}

/** The small name over rows of one kind. */
export const SideLabel = ({ children }: { children: ReactNode }) => <p className="nav-label">{children}</p>;

/** What is under one of the first rows. */
export const SideKids = ({ children }: { children: ReactNode }) => <div className="gl-kids" role="group">{children}</div>;

/** The same under a group, which scrolls by itself where there is no room for all of it. */
function GroupKids({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), more = useMoreSides(box, 1, true);
  return <div className="gl-kids" role="group" data-more={more ?? undefined} ref={box}><div>{children}</div></div>;
}

const Twist = () => <Icon name="forward" />;

/** One of the first rows that holds items of one kind: the icon of the module they are from, in that module's colour, its
 * name, which folds them away and out again once there are any, and at the right the way to add one. */
export function SideGroup({ icon, hue, name, add, adds, onAdd, acts, drop, fold, has, lit, children }: {
  icon: IconName; hue: string; name: string; add: string;
  /** The way to add one opens a card to choose from ("card"), or makes it at once. */
  adds?: "card";
  onAdd(by: HTMLElement): void;
  acts?: ReactNode; drop?: DropProps;
  fold: Fold;
  /** Whether there is anything in it. */
  has: boolean;
  /** What is in use is in it, which only it says while it is folded. */
  lit?: boolean;
  children?: ReactNode;
}) {
  const what = <><span className="gl-mark" data-k={hue}><Icon name={icon} /></span><span className="gl-group-name">{name}</span></>;
  return (
    <section className="gl-group" aria-label={name}>
      <div className="gl-group-h" data-lit={(lit && !fold.open) || undefined} {...drop}>
        {has
          ? <button type="button" className="gl-group-fold" aria-expanded={fold.open} onClick={fold.onToggle}>{what}<Twist /></button>
          : <span className="gl-group-fold">{what}</span>}
        {has && fold.open && acts}
        <button type="button" className="nt-ib" aria-haspopup={adds && "dialog"} onClick={(event) => onAdd(event.currentTarget)} aria-label={add} title={add}><Icon name="plus" /></button>
      </div>
      {has && fold.open && <GroupKids>{children}</GroupKids>}
    </section>
  );
}

/** A row's name written in its place. */
function RowName({ name, mark, label, most = 120, done }: { name: string; mark: ReactNode; label: string; most?: number; done(name: string | null): void }) {
  const field = useInPlace<HTMLInputElement>(done);
  return <span className="nt-node-main">{mark}<input {...field} className="nt-node-rename" defaultValue={name} maxLength={most} aria-label={label} /></span>;
}

export function SideRow({ mark, name, under, title, depth, open, onToggle, current, lit, gone, onOpen, onDrag, onMenu, add, end, drop, naming }: {
  mark?: ReactNode;
  name: string;
  /** A small line under the name: the goal it is in. */
  under?: string;
  /** Said under the pointer; the name itself when there is nothing more to say. */
  title?: string;
  /** In a tree: how far in it stands; one of the first rows has none. And for one with rows under it, whether they show
   * and the triangle that says so. */
  depth?: number;
  open?: boolean;
  onToggle?(): void;
  /** The one in use. */
  current?: boolean;
  /** Out beside the one in use. */
  lit?: boolean;
  /** No longer there: it opens nothing. */
  gone?: boolean;
  onOpen(): void;
  onDrag?: DragEventHandler<HTMLElement>;
  /** Its menu, beside the button pressed: a right-click and the row's ···. */
  onMenu?(by: HTMLElement): void;
  /** The way to put something in it, at its very end, as on a page of the notes' tree. */
  add?: { label: string; run(by: HTMLElement): void };
  /** After the name. */
  end?: ReactNode;
  drop?: DropProps;
  /** Its name is being written: what the field is called, how long it may be, and `done` with the new one, or null when it
   * is let be. */
  naming?: { label: string; most?: number; done(name: string | null): void };
}) {
  const twist = onToggle && <button type="button" className="nt-tw" data-open={open || undefined} aria-expanded={!!open} onClick={onToggle} aria-label={t("shelf.unfold", { name })}><Twist /></button>;
  if (naming) return <div className="nt-node gl-row">{depth !== undefined && <span className="nt-tw-space" />}<RowName name={name} mark={mark} {...naming} /></div>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right button are more ways to do what its buttons do
    <div className="nt-node gl-row" data-first={depth === undefined || undefined} data-plain={!mark || undefined} data-two={under !== undefined || undefined} data-current={current || undefined} data-lit={lit || undefined} data-gone={gone || undefined} style={depth ? { "--d": depth } as CSSProperties : undefined}
      draggable={!!onDrag} onDragStart={onDrag} onContextMenu={onMenu && ((event) => { event.preventDefault(); onMenu(event.currentTarget); })} {...drop}>
      {depth !== undefined && (twist ?? <span className="nt-tw-space" />)}
      <button type="button" className="nt-node-main" aria-current={current ? "page" : undefined} aria-disabled={gone || undefined} title={title ?? name} onClick={() => { if (!gone) onOpen(); }}>
        {mark}<span className="nt-name">{name}{under !== undefined && <small>{under}</small>}</span>{end}
      </button>
      {depth === undefined && twist}
      {onMenu && <button type="button" className="nt-add" onClick={(event) => onMenu(event.currentTarget)} aria-haspopup="menu" aria-label={t("desks.more", { name })} title={t("desks.moreShort")}><Icon name="more" /></button>}
      {add && <button type="button" className="nt-add" onClick={(event) => add.run(event.currentTarget)} aria-haspopup="dialog" aria-label={`${add.label}: ${name}`} title={add.label}><Icon name="plus" /></button>}
    </div>
  );
}
