/** What this device prefers: the text size, send key and the phone dock's shortcuts. Kept in localStorage like the colour scheme
 * (scheme.ts), so a phone and the Mac can differ; public/scheme.js applies the text size before the first paint.
 */
import { useSyncExternalStore } from "react";
import { stored, storedNames, store, storeJson } from "./stored.ts";

export type TextSize = "small" | "normal" | "large";
/** `enter`: Enter sends and Shift+Enter breaks the line. `mod`: ⌘/Ctrl+Enter sends and Enter breaks the line. */
export type SendKey = "enter" | "mod";
export const TEXT_SIZES: TextSize[] = ["small", "normal", "large"];
export const SEND_KEYS: SendKey[] = ["enter", "mod"];

const SIZE_KEY = "zirma.textSize";
const SEND_KEY = "zirma.sendKey";
const DOCK_KEY = "zirma.dockShortcuts";
/** Where the one shortcut there was until 2026-12-26 is kept, for a device that has not chosen since. */
const OLD_DOCK_KEY = "zirma.dockShortcut";
/** Notes, the module used most, and Links, whose things are mostly read on a phone. Chats is a step inside Zirma's
 * sheet, beside the dock (docs/design/chat.md §4.4), and can be chosen here. */
const DOCK_DEFAULTS: readonly string[] = ["note.list", "link.list"];

/** The dock's shortcuts from left to right; an empty string is a place left out. */
function readDock(): readonly string[] {
  const saved = storedNames(DOCK_KEY);
  if (saved.length === DOCK_DEFAULTS.length) return saved;
  const old = stored(OLD_DOCK_KEY);
  if (old === null) return DOCK_DEFAULTS;
  // The one chosen before stays where it was; beside it goes the default it is not.
  return [old, old === "link.list" ? "note.list" : "link.list"];
}
const root = document.documentElement;

let size: TextSize = (() => { const value = stored(SIZE_KEY); return value === "small" || value === "large" ? value : "normal"; })();
let dockShortcuts = readDock();
let send: SendKey = stored(SEND_KEY) === "mod" ? "mod" : "enter";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = () => listeners.forEach((listener) => listener());

function applySize(): void {
  if (size === "normal") delete root.dataset.text; else root.dataset.text = size;
}
applySize();
// Another window or tab of this device changed one.
addEventListener("storage", (event) => {
  if (event.key !== SIZE_KEY && event.key !== SEND_KEY && event.key !== DOCK_KEY && event.key !== null) return;
  const nextSize = stored(SIZE_KEY), nextSend = stored(SEND_KEY);
  size = nextSize === "small" || nextSize === "large" ? nextSize : "normal";
  dockShortcuts = readDock();
  send = nextSend === "mod" ? "mod" : "enter";
  applySize();
  emit();
});

export const useTextSize = (): TextSize => useSyncExternalStore(subscribe, () => size);
export function setTextSize(next: TextSize): void {
  size = next;
  store(SIZE_KEY, next === "normal" ? null : next);
  applySize();
  emit();
}

export const useSendKey = (): SendKey => useSyncExternalStore(subscribe, () => send);
export function setSendKey(next: SendKey): void {
  send = next;
  store(SEND_KEY, next === "enter" ? null : next);
  emit();
}

export const useDockShortcuts = (): readonly string[] => useSyncExternalStore(subscribe, () => dockShortcuts);
export function setDockShortcut(place: number, next: string): void {
  dockShortcuts = dockShortcuts.map((key, index) => index === place ? next : key);
  storeJson(DOCK_KEY, dockShortcuts);
  emit();
}

/** Whether this key press in a text box sends what is typed. Never while an IME is composing. */
export function sends(event: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; nativeEvent: { isComposing: boolean } }): boolean {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  return send === "mod" ? event.metaKey || event.ctrlKey : !event.shiftKey;
}
