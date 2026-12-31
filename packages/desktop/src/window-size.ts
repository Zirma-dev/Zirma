/** How large the main window opens and where: as it was left; on a Mac it was never opened on, at the default size, one
 * of three that Settings → General → Default window size offers, shrunk to what the screen has room for. Both are kept
 * with the app's own files, as a screen is this Mac's and no other device's. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface Size { width: number; height: number }
export interface Box extends Size { x: number; y: number }

/** `standard`: with the sidebar (224) and Zirma's panel (400) open, the page still has the 820 that its two columns, or
 * two things side by side in a goal, take (packages/ui/src/shell/layout.ts, pages/goal/MiddleSheets.tsx). */
export const WINDOW_SIZES = {
  small: { width: 1120, height: 760 },
  standard: { width: 1460, height: 920 },
  large: { width: 1720, height: 1000 },
} as const satisfies Record<string, Size>;
export type WindowSize = keyof typeof WINDOW_SIZES;

export const isWindowSize = (value: unknown): value is WindowSize => typeof value === "string" && Object.hasOwn(WINDOW_SIZES, value);

/** The size, or as much of it as the screen has room for (`area`: without the menu bar and the Dock). */
export function fitted(size: Size, area: Size): Size {
  return { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) };
}

/** Moved only as far as it takes to lie on the screen, and no larger than that has room for. */
function onto(box: Box, area: Box): Box {
  const { width, height } = fitted(box, area);
  const within = (at: number, from: number, room: number) => Math.round(Math.min(Math.max(at, from), from + room));
  return { x: within(box.x, area.x, area.width - width), y: within(box.y, area.y, area.height - height), width, height };
}

/** A window made this size where it stands: around its own middle, on its screen. */
export function resized(window: Box, size: WindowSize, area: Box): Box {
  const { width, height } = fitted(WINDOW_SIZES[size], area);
  return onto({ x: window.x + (window.width - width) / 2, y: window.y + (window.height - height) / 2, width, height }, area);
}

/** How much of a window's top has to be on the screen for it to be dragged from there. */
const GRIP = 100;

/** Where a window left at `left` opens: right there, partly off the screen too if that is how it was put; all of it on
 * the screen when it could not be reached there (its screen is gone) or the screen has less room now. */
export function placed(left: Box, area: Box): Box {
  const fits = left.width <= area.width && left.height <= area.height;
  const reached = left.x + left.width >= area.x + GRIP && left.x <= area.x + area.width - GRIP && left.y >= area.y && left.y <= area.y + area.height - GRIP;
  return fits && reached ? left : onto(left, area);
}

/** What is kept: the default size; where the window was left, and whether in full screen. */
export interface KeptWindow { size: WindowSize; left: Box | null; full: boolean }

const FILE = "window.json";
const isBox = (value: unknown): value is Box => {
  const box = value as Partial<Record<keyof Box, unknown>> | null | undefined;
  return !!box && [box.x, box.y, box.width, box.height].every((one) => Number.isFinite(one)) && (box.width as number) > 0 && (box.height as number) > 0;
};

/** `folder`: where the app keeps its own files. What is not there, or cannot be read, is as on a new Mac. */
export function keptWindow(folder: string): KeptWindow {
  let kept: Partial<Record<keyof KeptWindow, unknown>> = {};
  try { kept = (JSON.parse(readFileSync(join(folder, FILE), "utf8")) ?? {}) as typeof kept; } catch { /* nothing kept yet */ }
  return { size: isWindowSize(kept.size) ? kept.size : "standard", left: isBox(kept.left) ? kept.left : null, full: kept.full === true };
}

export function keepWindow(folder: string, change: Partial<KeptWindow>): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, FILE), JSON.stringify({ ...keptWindow(folder), ...change }));
}
