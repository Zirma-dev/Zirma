/** The world's side of reminders: what has been told, telling what `planReminders` says, and taking back what went
 * out of date before anyone saw it (docs/design/reminders.md §3, §4).
 *
 * A reminder is a notice of kind `reminder`, next to a `reminder.due` event. The notices are the record of what was
 * told: their payload lists the keys of the things they are about, so no other table is needed.
 */
import { appendEvent, forgetEvents } from "./events.ts";
import { createNotice, reminderPayloads, remindersToldSince, retireNotices } from "./notices.ts";
import type { ReminderBatch } from "./reminders.ts";
import type { ReminderItem } from "@zirma/protocol";
import type { World } from "./world.ts";

/** How far back what was told is looked up. Longer than any thing stays to be told (an hour's notice of a todo, a
 * day's look at mail), so a thing is never told twice. */
const TOLD_WITHIN_MS = 3 * 24 * 60 * 60_000;

/** Lets go of the reminders, told or not, about things of this kind that are no longer here (account-reads.ts): their
 * words are not the user's to have kept once the account they came from is gone. */
export function forgetReminders(world: World, source: ReminderItem["source"], here: ReadonlySet<string>): void {
  world.tx((db) => {
    const gone = reminderPayloads(db).filter(({ payload }) => ((payload.items ?? []) as ReminderItem[]).some((item) => item.source === source && !here.has(item.id)));
    forgetEvents(world, { seqs: gone.map(({ seq }) => seq) });
  });
}

/** The keys of everything told (or on its way) lately. */
export function remindersTold(world: World, now: number = world.now()): Set<string> {
  return remindersToldSince(world.db, now - TOLD_WITHIN_MS);
}

/** Makes a notice of each batch, and withdraws undelivered reminders about nothing in `current`. Returns how many
 * were made and withdrawn. */
export function tellReminders(world: World, batches: readonly ReminderBatch[], current: ReadonlySet<string>, now: number = world.now()): { told: number; withdrawn: number } {
  return world.tx((db) => {
    const withdrawn = retireNotices(db, { remindersNotIn: current }, { now });
    let told = 0;
    for (const batch of batches) {
      const ttlMs = batch.expiresAt - now;
      if (ttlMs <= 0) continue;
      const first = batch.items[0];
      const payload = { keys: batch.keys, items: batch.items };
      const event = appendEvent(db, { kind: "reminder.due", subject: `${first.source === "event" ? "calendar" : first.source}:${first.id}`, actor: "system", runId: null, now, payload });
      createNotice(db, { eventSeq: event.seq, kind: "reminder", payload, ttlMs, now });
      told++;
    }
    return { told, withdrawn };
  });
}
