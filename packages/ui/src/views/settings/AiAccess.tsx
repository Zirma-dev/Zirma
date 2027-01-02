/** Under a connected Google account: whether Zirma's AI may see and change it too (docs/design/google-mcp.md §4).
 *
 * The pages and the AI reach Google apart, each with a sign-in of its own, so this is off until the user turns it on and
 * says yes at Google once more; turning it off leaves the pages as they are, and takes what the AI was told with it. It
 * says who reads what the AI is told: with the clients that come with the app only the services that do not learn from
 * it, with the user's own whichever they chose. A subscription that learns unless its user turns that off is one of them
 * once they say here that they did. A client of their own for the pages needs a second one for the AI, made here.
 */
import { useState } from "react";
import type { AiSubscription, ConnectionsResponse, GoogleAccount, GoogleCapability } from "@zirma/protocol";
import { MODELS } from "../../coreReads.ts";
import { t, type Key } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { useRead } from "../../useRead.ts";
import { GoogleClientSetup } from "./GoogleClientSetup.tsx";

/** What the AI has a use for: stars and the archive are the user's, by hand. */
export const USES: GoogleCapability[] = ["calRead", "calWrite", "mailRead", "mailSend"];
const capName = (id: GoogleCapability) => t(`settings.cap.${id}` as Key);

/** `model`: the one picked as the default (`provider/id`); the engine's own when none is. `onTraining`: the user says
 * whether training is off in a subscription; absent where another account's card asks already. */
export function AiAccess({ account, client, model, busy, onAllow, onStop, onClient, onTraining }: {
  account: GoogleAccount; client: ConnectionsResponse["google"]["client"]; model?: string | null; busy: boolean;
  onAllow(): void; onStop(): void; onClient(): void; onTraining?(one: AiSubscription, off: boolean): void;
}) {
  const [making, setMaking] = useState(false);
  const models = useRead(MODELS).data?.models;
  const { ai } = account, given = USES.filter((cap) => account.capabilities.includes(cap));
  // With all of it turned off above it has nothing to see, and is still the user's to shut out, with what it read.
  if (!given.length && !ai) return null;
  const has = ai?.capabilities ?? [], more = !!ai && !ai.broken && given.some((cap) => !has.includes(cap));
  const now = models?.find((one) => (model ? `${one.provider}/${one.id}` === model : one.engineDefault));
  // Only of a subscription the user has signed in to, and while there is something for it to be told.
  const plans = ai && given.length && onTraining ? (client.subscriptions ?? []).filter((one) => models?.some(({ provider }) => provider === one.provider)) : [];
  const asked = plans.some((one) => !one.off && one.provider === now?.provider);
  const note = !given.length ? t("settings.ai.idle") : !client.ai ? t("settings.ai.client") : !ai ? t("settings.ai.off") : more && has.length ? t("settings.ai.more")
    : has.length ? t("settings.ai.on", { caps: has.map(capName).join(t("list.sep")) }) : t("settings.ai.none");
  return (
    <>
      <div className="set-row sub has-logo set-ai">
        <span className="logo"><Icon name="zirma" /></span>
        <span className="set-name">{t("settings.ai")}</span>
        <span className="set-note">{note}</span>
        <span className="set-end">
          {!client.ai && given.length > 0 && <button type="button" className="set-button ghost" aria-expanded={making} onClick={() => setMaking(!making)}>{t("settings.ai.client.start")}</button>}
          {client.ai && given.length > 0 && ai?.broken && <><span className="set-status need">{t("settings.status.reconnect")}</span>
            <button type="button" className="set-button" disabled={busy} onClick={onAllow}>{t("settings.reconnect")}</button></>}
          {client.ai && more && <button type="button" className="set-button" disabled={busy} onClick={onAllow}>{t("settings.ai.allow")}</button>}
          {(client.ai || ai) && <button type="button" className="switch" role="switch" aria-checked={!!ai} aria-label={t("settings.ai")} disabled={busy || (account.broken && !ai)} onClick={ai ? onStop : onAllow} />}
        </span>
      </div>
      {making && !client.ai && <div className="set-flow"><GoogleClientSetup use="ai" onSaved={() => { setMaking(false); onClient(); }} /></div>}
      {ai?.ended && !account.ended && <p className="set-ended">{t("settings.ai.ended")}</p>}
      {client.ai && given.length > 0 && (
        <p className="quiet small set-ai-who">
          {client.readers ? t("settings.ai.readers", { names: client.readers.join(t("list.sep")), subs: (client.subscriptions ?? []).map(({ name }) => name).join(t("list.sep")) }) : t("settings.ai.own")}
          {client.readers && now?.listed === false && !asked && <b>{t(now.provider === "openai" ? "settings.ai.unlisted.openai" : "settings.ai.unlisted", { model: now.name })}</b>}
        </p>
      )}
      {plans.map((one) => one.off ? (
        <p key={one.provider} className="quiet small set-ai-who">{t("settings.ai.trainingOff", { name: one.name })} <button type="button" className="web-inline-link" onClick={() => onTraining!(one, false)}>{t("settings.ai.trainingOff.undo")}</button></p>
      ) : (
        <div key={one.provider} className="set-flow">
          <p>{t("settings.ai.turnOff", { name: one.name, setting: one.setting })}</p>
          <div className="set-actions">
            <a className="set-button ghost" href={one.at} target="_blank" rel="noopener noreferrer">{t("settings.ai.turnOff.open", { name: one.name })}</a>
            <button type="button" className="set-button" onClick={() => onTraining!(one, true)}>{t("settings.ai.turnOff.done")}</button>
          </div>
        </div>
      ))}
    </>
  );
}
