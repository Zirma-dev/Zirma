/** Says on the bottom line what was just done to Zirma's own calendar, with Undo, which takes back all of it. A change
 * to one of Google's says nothing here: the page draws it on its way. */
import { useCallback } from "react";
import type { CalendarWritten } from "@zirma/module-calendar/types";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { calendarRefusal } from "../../shell/calendarRefusal.ts";
import { useTell } from "../../shell/Tell.tsx";

export type Did = (what: "added" | "changed" | "deleted", title: string, written: CalendarWritten) => void;

/** `undone`: what the page drew of it itself is no longer so. A change undone at once may never be told of: what the
 * home node tells is then the same as before it. */
export function useDid(undone: () => void): Did {
  const api = useClient(), tell = useTell();
  return useCallback((what, title, { undo: change }) => {
    if (!change) return;
    tell.say({
      text: t(`cal.did.${what}`, { title }),
      undo: () => { api.op("calendar.undo", { change }).then(() => { undone(); tell.say({ text: t("said.undone") }); }, (error: unknown) => tell.failed(calendarRefusal(error))); },
    });
  }, [api, tell, undone]);
}
