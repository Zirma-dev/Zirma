/** What opens over the calendar, one at a time: an event's details, the event being typed, the question before a delete. */
import { useState, type FormEvent } from "react";
import type { Proposal } from "@zirma/protocol";
import { WEEKDAYS } from "@zirma/module-calendar/repeat";
import { GOOGLE_NOTES_MAX, NOTES_MAX, type CalendarEvent, type CalendarFields, type CalendarOp, type CalendarPending, type CalendarWritten } from "@zirma/module-calendar/types";
import { useClient } from "../../client.tsx";
import { Explained } from "../../failure.ts";
import { Linked, OutLink } from "../../markdown/Linked.tsx";
import { t } from "../../i18n/index.ts";
import { calendarName } from "../../calendarName.ts";
import { alreadyGone, calendarRefusal, changedTo } from "../../shell/calendarRefusal.ts";
import { slipReasons, type Slip } from "../../shell/said.ts";
import { Select } from "../../shell/Select.tsx";
import { addDays, byWeek, dayLabel, daysOn, draftAsked, draftWhen, firstDay, HOW_OFTEN, key, clock, isOwn, minutesIn, dayDiff, eventWhen, pressDay, sameWhen, whenFields, whenText, type Shown, type Draft, type Often, type Target } from "./model.ts";
import { ProposalSteps } from "../../shell/ProposalSteps.tsx";
import { useDecisionProblem, useProblem } from "../../shell/Problem.tsx";
import { useAccept } from "../../shell/useAccept.ts";
import type { Did } from "./useDid.ts";

export function EventCard({ event, proposal, slip, onClose, onEdit, onDelete, onSay }: { event: Shown; proposal?: Proposal; slip?: Slip; onClose(): void; onEdit?: () => void; onDelete?: () => void; onSay?: () => void }) {
  const api = useClient(), accept = useAccept();
  const when = whenText(event);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useDecisionProblem();
  /** Yes or no to Zirma's proposal, from where it would land. */
  const decide = (yes: boolean) => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    (yes ? accept(proposal) : api.decline(proposal.id)).then(onClose, (reason: Error) => { setError(reason); setBusy(false); });
  };
  return (
    <div className="ev-edit ev-view" data-k={event.k} role="dialog" aria-modal="true" aria-label={event.title}>
      <div className="ev-card-head">
        <b><span className="mark" data-k={event.k} />{event.title}</b>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")} autoFocus>×</button>
      </div>
      <p>{when}</p>
      {event.location && <p><Linked text={event.location} /></p>}
      <p className="quiet">
        {calendarName(event.calendar, event.account)}
        {event.attendees > 1 && ` · ${t("cal.attendees", { n: event.attendees })}`}
        {event.response === "declined" && ` · ${t("cal.declined")}`}
        {event.response === "needsAction" && ` · ${t("cal.unanswered")}`}
      </p>
      <p className="ev-card-links">
        {onEdit && <button type="button" className="link" onClick={onEdit}>{t("cal.edit")}</button>}
        {/* Words about it go in the line under the page: the card steps aside. */}
        {onSay && <button type="button" className="link" onClick={onSay}>{t("say.open")}</button>}
        {onDelete && <button type="button" className="link ev-delete" onClick={onDelete}>{t("cal.delete")}</button>}
        {event.meeting && <OutLink href={event.meeting}>{t("cal.join")}</OutLink>}
        {event.link && <OutLink href={event.link}>{t("cal.open")}</OutLink>}
        {event.pending && <span className="quiet">{t(event.asking ? "cal.asking" : "cal.pending")}</span>}
      </p>
      {proposal && (
        <>
          <p className="quiet">{[t("cal.proposed"), ...(slip ? slipReasons(slip) : [])].join(" · ")}</p>
          <ProposalSteps steps={proposal.steps} />
          <div className="ev-foot">
            <span className={error ? "ev-error" : undefined} role={error ? "alert" : undefined}>{error}</span>
            <button type="button" className="ghost" disabled={busy} onClick={() => decide(false)}>{t("common.no")}</button>
            <button type="button" disabled={busy} onClick={() => decide(true)}>{proposal.steps.length > 1 ? t("inbox.acceptN", { n: proposal.steps.length }) : t("inbox.accept")}</button>
          </div>
        </>
      )}
    </div>
  );
}

type From = "this" | "onwards";
/** An event of Zirma's own that repeats is changed or deleted at one time, or from that time on. */
const goesOn = (event: CalendarEvent) => isOwn(event) && !!event.recurring;
function FromSwitch({ value, onChange }: { value: From; onChange(next: From): void }) {
  return (
    <div className="mode-switch ev-from" role="group" aria-label={t("cal.from")}>
      {(["this", "onwards"] as const).map((each) => <button type="button" key={each} aria-pressed={value === each} onClick={() => onChange(each)}>{t(`cal.from.${each}`)}</button>)}
    </div>
  );
}

/** Deleting an event is asked once, in the same kind of card over the page: what goes, when it was, and who hears of
 * it. One of Google's cannot be taken back from here. */
export function DeleteAsk({ event, did, onClose, onDeleted }: { event: CalendarEvent; did: Did; onClose(): void; onDeleted(change: CalendarPending): void }) {
  const api = useClient();
  const [from, setFrom] = useState<From>("this");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useProblem();
  const remove = () => {
    setBusy(true);
    setError(null);
    const deleted = (written?: CalendarWritten) => {
      if (written) did("deleted", event.title, written);
      onDeleted({ id: event.id, account: event.account, calendarId: event.calendarId, added: false, removed: true });
      onClose();
    };
    // One that is gone already is as good as deleted.
    api.op("calendar.delete", { account: event.account, id: event.id, ...(goesOn(event) ? { from } : {}) }).then(({ result }) => deleted(result as CalendarWritten), (reason: unknown) => alreadyGone(reason) ? deleted() : setError(calendarRefusal(reason)))
      .finally(() => setBusy(false));
  };
  const hint = event.attendees > 1 ? t("cal.tellsGuests", { n: event.attendees - 1 }) : event.recurring && !goesOn(event) ? t("cal.deleteOne") : "";
  return (
    <div className="ev-edit ev-ask" data-k={event.k} role="alertdialog" aria-modal="true" aria-label={t("cal.deleteAsk", { title: event.title })}>
      <b>{t("cal.deleteAsk", { title: event.title })}</b>
      <p>{whenText(event)}{hint && ` · ${hint}`}</p>
      {goesOn(event) && <FromSwitch value={from} onChange={setFrom} />}
      <div className="ev-foot">
        <span className={error ? "ev-error" : undefined} role={error ? "alert" : undefined}>{error}</span>
        <button type="button" className="ghost" onClick={onClose} autoFocus>{t("common.cancel")}</button>
        <button type="button" className="danger" disabled={busy} onClick={remove}>{t(busy ? "cal.deleting" : "cal.delete")}</button>
      </div>
    </div>
  );
}

/** How often a new event is: once, or on which days and until when. A day the fields do not begin on is said. */
function OftenFields({ draft, starts, onChange }: { draft: Draft; starts: string | null; onChange(often: Often): void }) {
  const { often } = draft, set = (fields: Partial<Often>) => onChange({ ...often, ...fields });
  return (
    <>
      <Select className="ev-field field-select" value={often.every} label={t("cal.often")} onChange={(every) => set({ every: every as Often["every"] })}
        options={HOW_OFTEN.map((every) => ({ value: every, label: t(`cal.often.${every}`) }))} />
      {often.every !== "none" && (
        <div className="ev-when ev-often">
          {byWeek(often) && (
            <div className="ev-days" role="group" aria-label={t("cal.often.on")}>
              {WEEKDAYS.map((day, n) => {
                // 2024-01-01 was a Monday.
                const name = (weekday: "narrow" | "long") => dayLabel(`2024-01-0${n + 1}`, { weekday });
                return <button type="button" key={day} aria-pressed={daysOn(draft).includes(day)} aria-label={name("long")} onClick={() => set({ on: pressDay(draft, day) })}>{name("narrow")}</button>;
              })}
            </div>
          )}
          <label className="ev-until"><span>{t("cal.often.until")}</span><input type="date" aria-label={t("cal.often.untilDay")} value={often.until} min={draft.date} onChange={(change) => set({ until: change.target.value })} /></label>
          {(starts !== draft.date || !often.until) && (
            <span className="quiet">{[...(!starts ? [t("cal.often.never")] : starts !== draft.date ? [t("cal.often.starts", { day: dayLabel(starts, { weekday: "short", month: "short", day: "numeric" }) })] : []),
              ...(often.until ? [] : [t("cal.often.forGood")])].join(" · ")}</span>
          )}
        </div>
      )}
    </>
  );
}

/** Some of an event's fields in a few words: what someone else changed. Its notes, and a place taken away, by name. */
function fieldsText({ title, when, location, notes }: CalendarFields, event: CalendarEvent): string {
  return [
    ...(title ? [title.length > 40 ? `${title.slice(0, 39)}…` : title] : []), ...(when ? [whenText({ ...event, ...whenFields(when) })] : []),
    ...(location !== undefined ? [location.slice(0, 40) || t("cal.location")] : []), ...(notes !== undefined ? [t("cal.notes")] : []),
  ].join(" · ");
}

/** The event being typed: its title, when it is, where it goes, and Save. Saving is the user's yes: there is no
 * proposal in between, and `onSaved` gets what to draw until the home node tells of it.
 * `zone`: the home node's, whose clock says which day a time of a repeating one is on.
 * `range`: the days Google is read on. `connected`: an account is (a new event in Zirma's own calendar then says so,
 * when there is no choice). */
export function EventEditor({ draft, targets, k, range, zone, connected, did, onChange, onClose, onSaved, onDelete }: {
  draft: Draft; targets: Target[]; k: string; range: { from: string; to: string }; zone: string; connected: boolean; did: Did;
  onChange(next: Draft): void; onClose(): void; onSaved(change: CalendarPending): void; onDelete?: () => void;
}) {
  const api = useClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useProblem();
  const [from, setFrom] = useState<From>("this");
  /** What someone else made of the fields typed in since the event was opened, once a save was refused for it: saved
   * again, the user has seen it and wants theirs. */
  const [told, setTold] = useState<CalendarFields>({});
  const event = draft.event;
  const typed = draftWhen(draft), asked = draftAsked(draft, zone), when = asked?.when;
  const bounds = event || isOwn(draft) ? undefined : range;
  const set = (fields: Partial<Draft>) => { setError(null); onChange({ ...draft, ...fields }); };
  /** Moving the start keeps the length. */
  const setStart = (start: string) => {
    if (!/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(draft.start) || !/^\d\d:\d\d$/.test(draft.end)) return set({ start });
    const length = (minutesIn(draft.end) - minutesIn(draft.start) + 1440) % 1440 || 60;
    set({ start, end: clock((minutesIn(start) + length) % 1440) });
  };
  const setDate = (date: string) => set({ date, endDate: date && draft.date && draft.endDate >= draft.date ? addDays(date, dayDiff(draft.date, draft.endDate)) : date });
  const wraps = !draft.allDay && !draft.span && !!typed && draft.end <= draft.start;

  const save = (submit?: FormEvent) => {
    submit?.preventDefault();
    const title = draft.title.trim(), location = draft.location.trim(), notes = draft.notes?.trim();
    if (!when || !title || saving) return;
    let op: CalendarOp, input: Record<string, unknown>, change: CalendarPending;
    if (event) {
      const were = { title: event.title, when: eventWhen(event), location: event.location ?? "", notes: draft.notesWere, ...told };
      const changes = {
        ...(title !== were.title ? { title } : {}), ...(sameWhen(when, were.when) ? {} : { when }),
        ...(location !== were.location ? { location } : {}), ...(notes !== undefined && notes !== were.notes.trim() ? { notes } : {}),
      };
      if (!Object.keys(changes).length) return onClose();
      op = "calendar.edit";
      input = { account: event.account, id: event.id, ...changes, were, ...(goesOn(event) ? { from } : {}) };
      change = { id: event.id, account: event.account, calendarId: event.calendarId, added: false, ...changes };
    } else {
      op = "calendar.create";
      input = { account: draft.account, calendarId: draft.calendarId, title, ...asked, ...(location ? { location } : {}), ...(notes ? { notes } : {}) };
      change = { id: "", account: draft.account, calendarId: draft.calendarId, added: true, title, when, ...(location ? { location } : {}) };
    }
    setSaving(true);
    setError(null);
    api.op(op, input).then((response) => {
      const written = response.result as CalendarWritten;
      if (written.changed) onSaved({ ...change, ...(event ? {} : { id: written.id }), ...(written.k ? { k: written.k } : {}) });
      did(event ? "changed" : "added", title, written);
      onClose();
    }, (reason: unknown) => {
      const now = event && changedTo(reason);
      if (now) setTold((before) => ({ ...before, ...now }));
      setError(now ? new Explained(t("cal.err.changed", { now: fieldsText(now, event) })) : calendarRefusal(reason));
    }).finally(() => setSaving(false));
  };

  const hint = event && event.attendees > 1 ? t("cal.tellsGuests", { n: event.attendees - 1 }) : event?.recurring && !goesOn(event) ? t("cal.onlyThis")
    : !event && connected && targets.length === 1 && isOwn(draft) ? t("cal.toOwn") : "";
  return (
    <form className="ev-edit" data-k={k} role="dialog" aria-modal="true" aria-label={t(event ? "cal.edit" : "cal.newEvent")} onSubmit={save}
      onKeyDown={(press) => { if (!press.nativeEvent.isComposing && press.key === "Enter" && (press.metaKey || press.ctrlKey)) save(); }}>
      <div className="ev-card-head">
        <input className="ev-title" value={draft.title} onChange={(change) => set({ title: change.target.value })} placeholder={t("cal.title")} aria-label={t("cal.title")} maxLength={300} autoFocus />
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")}>×</button>
      </div>
      <div className="ev-when">
        <input type="date" value={draft.date} min={bounds?.from} max={bounds?.to} onChange={(change) => setDate(change.target.value)} aria-label={t("cal.date")} required />
        {draft.allDay ? (
          <><span>–</span><input type="date" value={draft.endDate} min={draft.date} onChange={(change) => set({ endDate: change.target.value })} aria-label={t("cal.endDate")} required /></>
        ) : (
          <>
            <span className="ev-times">
              <input type="time" value={draft.start} onChange={(change) => setStart(change.target.value)} aria-label={t("cal.start")} required />
              <span>–</span>
              <input type="time" value={draft.end} onChange={(change) => set({ end: change.target.value })} aria-label={t("cal.end")} required />
            </span>
            {wraps && <span className="quiet">{t("cal.nextDay")}</span>}
            {draft.span > 0 && <span className="quiet">{t("cal.plusDays", { n: draft.span })}</span>}
          </>
        )}
        <label className="ev-allday"><input type="checkbox" aria-label={t("cal.allDay")} checked={draft.allDay} onChange={(change) => set({ allDay: change.target.checked, span: 0, endDate: draft.endDate >= draft.date ? draft.endDate : draft.date })} />{t("cal.allDay")}</label>
      </div>
      {!event && draft.date && <OftenFields draft={draft} starts={when ? firstDay(when) : null} onChange={(often) => set({ often })} />}
      {!event && targets.length > 1 && (
        <Select className="ev-field field-select" value={`${draft.account}|${draft.calendarId}`} label={t("cal.calendar")}
          onChange={(next) => { const target = targets.find((candidate) => key({ account: candidate.account, calendarId: candidate.id }) === next); if (target) set({ account: target.account, calendarId: target.id }); }}
          options={targets.map((target) => ({ value: `${target.account}|${target.id}`, label: `${calendarName(target.name, target.account)}${!isOwn(target) && targets.some((other) => other.account !== target.account && !isOwn(other)) ? ` · ${target.account}` : ""}` }))} />
      )}
      <input className="ev-field" value={draft.location} onChange={(change) => set({ location: change.target.value })} placeholder={t("cal.location")} aria-label={t("cal.location")} maxLength={300} />
      <textarea className="ev-field" rows={2} value={draft.notes ?? ""} disabled={draft.notes === null} onChange={(change) => set({ notes: change.target.value })} placeholder={t("cal.notes")} aria-label={t("cal.notes")} maxLength={event && !isOwn(event) ? GOOGLE_NOTES_MAX : NOTES_MAX} />
      {event && goesOn(event) && <FromSwitch value={from} onChange={setFrom} />}
      <div className="ev-foot">
        {onDelete && <button type="button" className="ghost ev-delete" onClick={onDelete}>{t("cal.delete")}</button>}
        <span className={error ? "ev-error" : "quiet"} role={error ? "alert" : undefined}>{error ?? hint}</span>
        <button type="button" className="ghost" onClick={onClose}>{t("common.cancel")}</button>
        <button type="submit" disabled={!when || !draft.title.trim() || saving}>{t(saving ? "cal.saving" : "cal.save")}</button>
      </div>
    </form>
  );
}
