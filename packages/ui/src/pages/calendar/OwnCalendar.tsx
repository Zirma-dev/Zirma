/** Settings → Accounts: the calendar Zirma keeps itself, to take along as a file (docs/design/own-calendar.md §4.8).
 * Not there while nothing is in it. */
import { OWN, type CalendarSnapshot } from "@zirma/module-calendar/types";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";

export function OwnCalendar({ snapshot }: { snapshot: CalendarSnapshot | undefined }) {
  if (!snapshot?.sources.some((source) => source.account === OWN && source.used)) return null;
  return (
    <section className="set-section">
      <div className="set-rows">
        <div className="set-row has-logo">
          <span className="set-logo" data-k="now"><Icon name="cal" /></span>
          <span className="set-name">{t("cal.own")}</span>
          <span className="set-note">{t("cal.own.note")}</span>
          <span className="set-end"><a className="set-button ghost" href="/api/calendar/export" download>{t("cal.own.export")}</a></span>
        </div>
      </div>
    </section>
  );
}
