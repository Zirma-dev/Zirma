/** The pages a conversation is about now, as its next question will be (core runs.ts conversationScope says the same):
 * those of its latest turn that had some, since a message can bring other pages. An automation's firing starts afresh
 * (docs/design/automations.md §4), so pages picked for a question under an earlier one are left behind with it. */
import type { Run } from "@zirma/protocol";
import type { Scope } from "../shell/about.ts";

export function scopeNow(runs: readonly Pick<Run, "conversationId" | "createdAt" | "context" | "automationId">[], conversation: string | null | undefined): Scope | null {
  if (!conversation) return null;
  let latest: (typeof runs)[number] | undefined;
  for (const run of runs) {
    if (run.conversationId !== conversation || (!run.context?.scope && !run.automationId)) continue;
    if (!latest || run.createdAt > latest.createdAt) latest = run;
  }
  return latest && !latest.automationId ? latest.context?.scope ?? null : null;
}
