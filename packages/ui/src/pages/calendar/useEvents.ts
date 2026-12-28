/** Every event there is to draw: the mirror's, those of Zirma's own calendar on days the mirror does not hold, those
 * on their way to Google, and what Zirma proposes. A change made on this page is drawn at once, before the home node
 * has told of it. */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Proposal } from "@zirma/protocol";
import type { CalendarEvent, CalendarPending, CalendarSnapshot, CalendarWhen } from "@zirma/module-calendar/types";
import { query } from "../../reads.ts";
import { useRead } from "../../useRead.ts";
import { isOwn, proposedEvents, same, whenFields, withPending, type Shown } from "./model.ts";

export interface Events {
  all: Shown[];
  /** A change that was just saved: drawn until the home node tells of it (on its way, or done already). */
  sent(change: CalendarPending): void;
  /** Takes back one that was refused. */
  unsend(change: CalendarPending): void;
  /** Takes back those made to Zirma's own calendar: the last of them was undone. */
  undone(): void;
  /** Where a proposed event was just put down: drawn there until the proposals come back with it. */
  retime(id: string, when: CalendarWhen): void;
  /** Only offer a decision once every event in this proposal shows the persisted time. */
  proposalFor(event: Shown): Proposal | undefined;
  forgetRetime(id: string): void;
}

/** `first`, `last`: the days on the page. */
export function useEvents(snapshot: CalendarSnapshot | undefined, proposals: readonly Proposal[] | undefined, { first, last }: { first: string; last: string }): Events {
  const [sent, setSent] = useState<CalendarPending[]>([]);
  const [retimed, setRetimed] = useState<Record<string, CalendarWhen>>({});
  useEffect(() => setRetimed({}), [proposals]);
  // Zirma's own calendar is known on any day: the ones the snapshot does not hold are asked for, and
  // again after any change, since the snapshot does not show one there.
  const beyond = !!snapshot?.sources.some((source) => isOwn(source) && source.used) && (first < snapshot.from || last > snapshot.to);
  const far = useRead<{ events: CalendarEvent[] }>(beyond ? query("calendar.days", { from: first, to: last }, { after: (event) => event.kind.startsWith("calendar.") }) : null).data?.events;
  // What the page drew itself goes once it is told: by the snapshot, or for those days by their own read, which comes
  // a moment after it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when a snapshot comes, not when other days are turned to
  useEffect(() => setSent((current) => (beyond ? current.filter(isOwn) : [])), [snapshot]);
  const undone = useCallback(() => setSent((current) => current.filter((change) => !isOwn(change))), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when those days have been read again
  useEffect(undone, [far]);

  const all = useMemo(() => {
    const sources = snapshot?.sources ?? [];
    const held = snapshot?.events ?? [], more = far?.filter((event) => !held.some((other) => same(other, event))) ?? [];
    return [
      ...withPending([...held, ...more], [...(snapshot?.pending ?? []), ...sent], sources),
      ...proposedEvents(proposals ?? [], sources).map((event) => (retimed[event.id] ? { ...event, ...whenFields(retimed[event.id]) } : event)),
    ];
  }, [snapshot, far, sent, proposals, retimed]);

  return {
    all, undone,
    proposalFor(event) {
      const id = event.proposed?.id;
      if (!id || all.some((other) => other.proposed?.id === id && retimed[other.id])) return undefined;
      return proposals?.find((proposal) => proposal.id === id);
    },
    sent: (change) => setSent((current) => [...current, change]),
    unsend: (change) => setSent((current) => current.filter((one) => one !== change)),
    retime: (id, when) => setRetimed((current) => ({ ...current, [id]: when })),
    forgetRetime: (id) => setRetimed(({ [id]: _, ...rest }) => rest),
  };
}
