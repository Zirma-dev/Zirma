/** The jots in Settings (docs/design/notes-jots.md §4): whether today's is on the notes' first page, and the page the days
 * are under. Another page moves nothing: the days of the one before stay in it. */
import type { NotesSnapshot } from "@zirma/module-notes/types";
import { JOTS } from "@zirma/module-notes/day";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { Select } from "../../shell/Select.tsx";
import { useTell } from "../../shell/Tell.tsx";
import { isDayPage, jotsName } from "./jots.ts";

/** The value that stands for the page Zirma makes, while it is not there. */
const OWN = "";

export function JotsSettings({ notes, hidden }: {
  notes: NotesSnapshot;
  /** The pages in goals' folders, which are not offered. */
  hidden: ReadonlySet<string>;
}) {
  const api = useClient(), tell = useTell();
  const { jots } = notes;
  if (!jots) return null;
  const set = (input: { page?: string | null; home?: boolean }): void => void api.op("note.jots", input).catch((error: unknown) => tell.failed(error));
  const pages = notes.pages.filter((page) => !page.zirma && !hidden.has(page.id) && !isDayPage(jots.page, page));
  const own = pages.some((page) => page.parent === null && page.id.toLowerCase() === JOTS.toLowerCase());
  const options = [
    ...(own ? [] : [{ value: OWN, label: t("notes.jots.under.new") }]),
    ...pages.map((page) => ({ value: page.id, label: [...page.id.split("/").slice(0, -1), page.id === jots.under ? jotsName(page.id) : page.title].join(" / ") })),
  ];
  return (
    <section className="set-group" aria-labelledby="settings-notes-jots">
      <header className="set-group-head"><h3 id="settings-notes-jots">{t("notes.jots")}</h3></header>
      <div className="set-rows">
        <div className="set-row">
          <span className="set-name">{t("notes.jots.home")}</span>
          <span className="set-end">
            <button type="button" className="switch" role="switch" aria-checked={jots.home} aria-label={t("notes.jots.home")} onClick={() => set({ home: !jots.home })} />
          </span>
        </div>
        <div className="set-row">
          <span className="set-name">{t("notes.jots.under")}</span>
          <span className="set-note">{t("notes.jots.under.note")}</span>
          <span className="set-end">
            <Select className="model-select field-select" label={t("notes.jots.under")} value={pages.some((page) => page.id === jots.under) ? jots.under : OWN} options={options}
              onChange={(page) => set({ page: page || null })} search={{ placeholder: t("notes.import.find"), none: t("notes.import.findNone") }} />
          </span>
        </div>
      </div>
    </section>
  );
}
