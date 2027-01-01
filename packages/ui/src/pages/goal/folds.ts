/** What the user folded or unfolded in the goals' sides (Side.tsx), stored on this device: the shelf's tree (ShelfTree.tsx),
 * a goal's notes, its links and its conversations (GoalSide.tsx). A row nobody touched is as it starts. */
import { useMemo, useSyncExternalStore } from "react";
import { readValue, writeValue } from "./deviceStore.ts";

const FOLDS = "zirma.shelf.unfolded";
type Said = Readonly<Record<string, boolean>>;
const said = () => (readValue(FOLDS) ?? {}) as Said;

export interface Fold { open: boolean; onToggle(): void }

let version = 0;
const listeners = new Set<() => void>();
const onFolds = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Over what is stored by now: another window may have folded something since. */
function set(row: string, open: boolean): void {
  writeValue(FOLDS, { ...said(), [row]: open });
  version += 1;
  for (const listener of listeners) listener();
}

/** Whether a row's own show, and the press that changes it. */
export function useFolds(): (row: string, starts: boolean) => Fold {
  const now = useSyncExternalStore(onFolds, () => version);
  const stored = useMemo(said, [now]);
  return (row, starts) => { const open = stored[row] ?? starts; return { open, onToggle: () => set(row, !open) }; };
}

/** The groups of a goal's side: its notes, its links, its conversations. All start unfolded. */
type Group = "chat" | "page" | "web";
const GROUPS: Record<Group, string> = { chat: "chats", page: "notes", web: "links" };
export const groupRow = (goal: string, kind: Group): string => `${GROUPS[kind]}:${goal}`;
/** Something came to a group: it is unfolded, so it is seen there. */
export function unfoldGroup(goal: string, kind: Group): void {
  const row = groupRow(goal, kind);
  if (said()[row] === false) set(row, true);
}
