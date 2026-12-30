/** A successful request can still describe a proposal that ran nothing. Keep this check
 * at the client boundary so even callers that ignore the response cannot act on a false yes. */
import { OWN } from "@zirma/module-calendar/types";
import type { Proposal, ProposalResponse, ProposalStep } from "@zirma/protocol";
import { t } from "@zirma/words/dict";

export type ExecutedProposal = Proposal & { state: "executed" };
/** A yes that ran nothing, in words. `state`: where the proposal stands instead, for a caller that can say more than
 * these words (a draft whose page changed). `code`: why a module refused one of its steps (protocol `REFUSAL_CODES`),
 * for failure.ts to say. */
export class ProposalNotExecuted extends Error {
  readonly state: Exclude<Proposal["state"], "executed">;
  readonly code: string | undefined;
  constructor(message: string, state: ProposalNotExecuted["state"], code?: string) { super(message); this.state = state; this.code = code; }
}

export function requireExecution(response: ProposalResponse): ProposalResponse & { proposal: ExecutedProposal } {
  const { proposal } = response;
  switch (proposal.state) {
    case "executed": return { ...response, proposal: { ...proposal, state: "executed" } };
    case "stale": throw new ProposalNotExecuted(t("inbox.out.stale"), proposal.state);
    case "expired": throw new ProposalNotExecuted(t("inbox.out.expired"), proposal.state);
    case "failed": throw new ProposalNotExecuted(t("inbox.out.failed"), proposal.state, proposal.outcome?.code);
    case "open":
    case "declined":
    case "superseded": throw new ProposalNotExecuted(t("fail.failed"), proposal.state);
    default: {
      const unexpected: never = proposal.state;
      throw new Error(`Unexpected proposal state: ${unexpected}`);
    }
  }
}

/** The decision can be complete while delivery is still queued. */
export function outcomeText({ outcome }: ExecutedProposal): string {
  if (outcome?.deliveryQueued === undefined) return t("inbox.approved");
  return t(outcome.deliveryQueued ? "inbox.out.queued" : "inbox.done");
}

/** What a proposal did in Zirma's own calendar, or null when it did nothing there. */
export function doneInCalendar(steps: readonly ProposalStep[]): string | null {
  const own = steps.filter((step) => step.op.startsWith("calendar.") && (step.input as { account?: string }).account === OWN);
  if (!own.length) return null;
  if (own.some((step) => step.op !== "calendar.add")) return t("cal.did.calendar");
  return own.length > 1 ? t("cal.did.added.n", { n: own.length }) : t("cal.did.added", { title: (own[0].input as { title: string }).title });
}
