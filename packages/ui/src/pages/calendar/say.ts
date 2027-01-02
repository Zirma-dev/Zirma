/** Puts an event in the line under the page: a day, an hour or "an hour later" moves it at once (shell/say.ts), as
 * saving it in the editor would; words that say more go to Zirma with the event. One of a Google account goes as the one
 * picked, without what it says: a model asks Google for that itself (docs/design/google-mcp.md §2). */
import { OWN, type CalendarPending, type CalendarWritten } from "@zirma/module-calendar/types";
import type { Client } from "../../api.ts";
import { t } from "../../i18n/index.ts";
import type { PageLine } from "../../shell/about.ts";
import { eventChange } from "../../shell/say.ts";
import { addDays, eventWhen, mondayOf, parse, whenText, type Shown } from "./model.ts";
import { calendarRefusal } from "../../shell/calendarRefusal.ts";
import type { Did } from "./useDid.ts";

export function sayAbout(api: Pick<Client, "op">, line: PageLine, event: Shown, today: string, sent: (change: CalendarPending) => void, did: Did): void {
  const nextMonday = addDays(mondayOf(today), 7);
  line.attach({
    key: `cal:say:${event.account}|${event.id}`, label: event.title.length > 24 ? `${event.title.slice(0, 23)}…` : event.title, placeholder: t("say.placeholder"),
    chips: [...(event.allDay ? [] : [t("say.later")]), t("todo.tomorrow"), t("todo.nextWeekday", { day: t("todo.weekdays").split(",")[parse(nextMonday).getDay()] })],
    send: async (words) => {
      const when = eventChange(words, today, event);
      if (!when) { await line.ask(event.account === OWN ? t("say.goal.event", { title: event.title, when: whenText(event), text: words }) : t("say.goal.eventPicked", { text: words }), { id: `calendar:${event.id}`, title: event.title.slice(0, 200) }); return; }
      const { result } = await api.op("calendar.edit", { account: event.account, id: event.id, when, were: { when: eventWhen(event) } }).catch((error: unknown) => { throw calendarRefusal(error); });
      // Nothing to change: nothing was sent.
      const written = result as CalendarWritten;
      if (written.changed) sent({ id: event.id, account: event.account, calendarId: event.calendarId, added: false, when });
      did("changed", event.title, written);
    },
  });
}
