import { applyNotesPatch } from "@zirma/module-notes/snapshot-patch";
import type { NotesSnapshot, NotesSnapshotPatch } from "@zirma/module-notes/types";
import type { StateResponse } from "@zirma/protocol";
import { shared } from "./share.ts";

/** The state just read, made of the last one's objects wherever they say the same (share.ts), and with the module
 * snapshots the home node left out because this device already holds them. Read again with nothing recorded since, it is
 * the last state itself, so nothing is drawn again. When only its place in the event log moved (`cursor`), its parts are
 * the ones held and it is another state: what waits for the lists to be that far (position.ts) has to hear that they are. */
export function mergeState(before: StateResponse | null, next: StateResponse): StateResponse {
  const { modulePatches, ...received } = next;
  if (!before) return received;
  const modules = { ...received.modules };
  const held = before.modules ?? {};
  for (const id of Object.keys(next.revisions ?? {})) if (!(id in modules) && id in held) modules[id] = held[id];
  const note = modulePatches?.note;
  if (note && !Object.hasOwn(received.modules ?? {}, "note") && held.note && before.revisions?.note === note.from) {
    modules.note = applyNotesPatch(held.note as NotesSnapshot, note.changes as NotesSnapshotPatch);
  }
  return shared(before, { ...received, modules });
}

/** The revisions of the snapshots a state holds, to ask for the next one with. */
export function heldRevisions(state: StateResponse | null): Record<string, string> | undefined {
  if (!state?.revisions) return undefined;
  const modules = state.modules ?? {};
  return Object.fromEntries(Object.entries(state.revisions).filter(([id]) => id in modules));
}
