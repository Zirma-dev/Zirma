/** Before Zirma may no longer read an account: what of it goes from here, and what Zirma wrote after reading it, which
 * the user may keep as their own (docs/design/google-mcp.md §9). `ai`: only Zirma's AI is shut out, the pages go on.
 */
import { useState } from "react";
import type { GoogleKept } from "@zirma/protocol";
import { t, type Key } from "../../i18n/index.ts";

/** What each thing is among the user's (`Wrote.ref`, which starts with its module's name), and where a module keeps it. */
const KINDS: Record<string, Key> = { todo: "page.todos", note: "page.notes", calendar: "page.calendar", link: "page.links", "link-topic": "links.tree.category", goal: "page.goals", automation: "page.automations", area: "areas.title", preference: "prefs.title" };

/** What goes of what they were shown, and what they keep as their own. */
export interface Choice { take: string[]; keep: string[] }

export function ForgetAccount({ ai, kept: { chats, wrote, unseen = [], waiting }, onConfirm, onCancel }: { ai: boolean; kept: GoogleKept; onConfirm(choice: Choice): void; onCancel(): void }) {
  const [mine, setMine] = useState<ReadonlySet<string>>(() => new Set(wrote.flatMap(({ ref, said }) => (said ? [ref] : []))));
  const turn = (ref: string) => setMine((now) => { const next = new Set(now); if (!next.delete(ref)) next.add(ref); return next; });
  const unsent = (ai ? waiting?.ai : waiting?.all) ?? 0;
  return (
    <div className="set-flow">
      {!ai && <p>{t("settings.disconnect.confirm")}</p>}
      {chats > 0 && <p>{t("settings.forget.chats", { n: chats })}</p>}
      {wrote.length > 0 && (
        <>
          <p>{t("settings.forget.wrote")}</p>
          <ul className="set-wrote">
            {wrote.map(({ ref, title }) => {
              const kind = KINDS[ref.split(":")[0]];
              return <li key={ref}><label><input type="checkbox" checked={!mine.has(ref)} onChange={() => turn(ref)} /><span>{title}</span>{kind && <small>{t(kind)}</small>}</label></li>;
            })}
          </ul>
        </>
      )}
      {unsent > 0 && <p>{t("settings.forget.waiting", { n: unsent })}</p>}
      {unseen.length > 0 && <p>{t("settings.forget.unseen", { places: unseen.map((id) => (KINDS[id] ? t(KINDS[id]) : id)).join(t("list.sep")) })}</p>}
      <div className="set-actions">
        <button type="button" className="set-button" onClick={() => onConfirm({ take: wrote.map(({ ref }) => ref).filter((ref) => !mine.has(ref)), keep: [...mine] })}>{t(ai ? "settings.ai.stop" : "settings.disconnect")}</button>
        <button type="button" className="set-button ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}
