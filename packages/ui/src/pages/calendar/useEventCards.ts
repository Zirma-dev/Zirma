/** What is open over the calendar (cards.tsx): one event's details, the event being typed, or the question before a
 * delete; and how a new event is started. */
import { useEffect, useState } from "react";
import type { CalendarEvent } from "@zirma/module-calendar/types";
import { clock, draftOf, ONCE, same, type Draft, type Shown, type Target } from "./model.ts";
import { query } from "../../reads.ts";
import { useRead } from "../../useRead.ts";

export interface EventCards {
  picked: Shown | null;
  draft: Draft | null;
  setDraft(draft: Draft | null): void;
  /** The event the user is being asked about deleting. */
  removing: CalendarEvent | null;
  open(event: Shown): void;
  edit(event: CalendarEvent): void;
  askDelete(event: CalendarEvent): void;
  /** Puts away what is open: the question first, then the draft, then the event. */
  close(): void;
  closePicked(): void;
  closeRemoving(): void;
  /** Whether a new event can be started on `day`. */
  canPlace(day: string): boolean;
  /** A new event on `day` from minute `at` to `until`. One already being typed is put there instead: placing it is
   * part of typing it. An event being changed stays where its fields say. */
  place(day: string, at: number, until: number): void;
}

export function useEventCards({ events, targets, known }: {
  events: Shown[]; targets: Target[];
  /** The days every calendar here is known on: a new event outside them might not be seen again. */
  known(day: string): boolean;
}): EventCards {
  const [picked, setPicked] = useState<Pick<CalendarEvent, "account" | "id"> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<CalendarEvent | null>(null);

  // An event's notes are read when it is opened to be changed, and put into the draft once; until then (or if they
  // cannot be) they are left alone. A read again while it is open changes nothing in what is being typed.
  const editing = draft?.event;
  const read = useRead<{ notes?: string }>(editing ? query("calendar.event", { account: editing.account, id: editing.id }) : null);
  const notes = read.data?.notes;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the event is named by its account and id, not by the draft's object
  useEffect(() => {
    if (!editing || typeof notes !== "string") return;
    setDraft((current) => current?.event && same(current.event, editing) && current.notes === null ? { ...current, notes, notesWere: notes } : current);
  }, [notes, editing?.account, editing?.id]);

  return {
    picked: picked ? events.find((event) => same(event, picked)) ?? null : null,
    draft, setDraft, removing,
    open(event) { if (event.draft) return; setDraft(null); setPicked({ account: event.account, id: event.id }); },
    edit(event) { setPicked(null); setDraft(draftOf(event)); },
    askDelete(event) { setDraft(null); setRemoving(event); },
    close: () => (removing ? setRemoving(null) : draft ? setDraft(null) : setPicked(null)),
    closePicked: () => setPicked(null),
    closeRemoving: () => setRemoving(null),
    canPlace: (day) => targets.length > 0 && known(day) && !draft?.event,
    place(day, at, until) {
      if (!targets.length || !known(day) || draft?.event) return;
      const time = { allDay: false, date: day, endDate: day, start: clock(at), end: clock(until), span: 0 };
      setPicked(null);
      setDraft(draft ? { ...draft, ...time } : { account: targets[0].account, calendarId: targets[0].id, title: "", often: ONCE, location: "", notes: "", notesWere: "", ...time });
    },
  };
}
