/** The user's yes to a proposal, wherever it is shown. What that did in Zirma's own calendar is said on the bottom
 * line with Undo, which takes back all of it: a timetable put in with one press goes out with one. */
import { useCallback } from "react";
import type { Proposal } from "@zirma/protocol";
import { useClient } from "../client.tsx";
import { t } from "../i18n/index.ts";
import { doneInCalendar, type ExecutedProposal } from "../proposalResult.ts";
import { calendarRefusal } from "./calendarRefusal.ts";
import { useTell } from "./Tell.tsx";

/** `told`: the bottom line says that it is done, so whoever asked need not. */
export function useAccept(): (proposal: Proposal) => Promise<{ proposal: ExecutedProposal; told: boolean }> {
  const api = useClient(), tell = useTell();
  return useCallback(async (seen) => {
    const { proposal } = await api.accept(seen), text = doneInCalendar(proposal.steps);
    if (text) tell.say({
      text, undo: () => { api.op("calendar.undo", { change: proposal.id }).then(() => tell.say({ text: t("said.undone") }), (error: unknown) => tell.failed(calendarRefusal(error))); },
    });
    return { proposal, told: !!text };
  }, [api, tell]);
}
