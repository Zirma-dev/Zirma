/** What the conversation a goal's ask bar stands under runs on (docs/design/talk-views.md §2.1 5): the model, thinking
 * and speed after the bar's field, as they are in the composer elsewhere. Changed in one that has begun, they are that
 * conversation's from its next turn on; picked in one that has not, its first question carries them. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Conversation } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { UNTUNED, type Tuned, type TuningPatch } from "../../conversation/SessionBar.tsx";
import { TalkTuning } from "../../conversation/TalkTuning.tsx";
import type { TalkHold } from "../../shell/about.ts";
import { useTell } from "../../shell/Tell.tsx";

/** `item`: the conversation in use in the middle, null when something else is; `id`: its conversation, null while
 * nothing has been said in it. */
export function useTalkTuning({ item, id, conversations, preferredModel }: {
  item: string | null; id: string | null; conversations: readonly Conversation[] | undefined; preferredModel: string | null;
}): { chip: ReactNode; tuning: TalkHold["tuning"] } {
  const api = useClient(), tell = useTell();
  const [picked, setPicked] = useState<Tuned>(UNTUNED);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was picked is for the one not begun that was in use then
  useEffect(() => () => setPicked(UNTUNED), [item, id]);
  const begun = id === null ? undefined : conversations?.find((one) => one.id === id);
  const { model, thinking, speed } = begun ?? picked;
  const change = useCallback((patch: TuningPatch) => {
    if (id === null) setPicked((was) => ({ ...was, ...patch }));
    else api.updateConversation(id, patch).catch((error: unknown) => tell.failed(error));
  }, [id, api, tell]);
  // The bar taking something new draws the app, this goal with it, again: so these are new only when what they say is.
  const loading = id !== null && !begun;
  const chip = useMemo(() => (item === null ? undefined
    : <TalkTuning tuned={{ ...UNTUNED, model, thinking, speed }} loading={loading} preferredModel={preferredModel} onChange={change} />), [item, model, thinking, speed, loading, preferredModel, change]);
  const tuning = useMemo(() => (item !== null && id === null && (model || thinking || speed) ? { model, thinking, speed } : undefined), [item, id, model, thinking, speed]);
  return { chip, tuning };
}
