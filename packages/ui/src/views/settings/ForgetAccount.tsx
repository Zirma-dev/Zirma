/** Before Zirma may no longer read an account: what of it goes from here, and what Zirma wrote after reading it, which
 * the user may keep as their own (docs/design/google-mcp.md §9). `ai`: only Zirma's AI is shut out, the pages go on.
 */
import { useState } from "react";
import type { GoogleKept } from "@zirma/protocol";
import { t, type Key } from "../../i18n/index.ts";

/** What each thing is among the user's (`Wrote.ref`, which starts with its module's name). */
const KINDS: Record<string, Key> = { todo: "page.todos", note: "page.notes", calendar: "page.calendar", link: "page.links" };

export function ForgetAccount({ ai, kept: { chats, wrote }, onConfirm, onCancel }: { ai: boolean; kept: GoogleKept; onConfirm(take: string[]): void; onCancel(): void }) {
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  const turn = (ref: string) => setMine((now) => { const next = new Set(now); if (!next.delete(ref)) next.add(ref); return next; });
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
      <div className="set-actions">
        <button type="button" className="set-button" onClick={() => onConfirm(wrote.map(({ ref }) => ref).filter((ref) => !mine.has(ref)))}>{t(ai ? "settings.ai.stop" : "settings.disconnect")}</button>
        <button type="button" className="set-button ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}
