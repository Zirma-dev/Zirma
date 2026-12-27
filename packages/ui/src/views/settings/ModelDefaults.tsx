/** The default model and thinking level, used by any conversation that has not chosen its own: on the home node's
 * Settings → Models among the sign-ins (ModelSettings.tsx), and on a paired device above the subscription usage
 * (PairedModels, below). They are the user's settings, not credentials, so any paired device may change them; signing
 * in and keys stay on the home node (docs/design/settings-and-connections.md §3.4).
 */
import { useState } from "react";
import type { ThinkingLevel, UserSettings } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { MODELS } from "../../coreReads.ts";
import { useRead } from "../../useRead.ts";
import { t } from "../../i18n/index.ts";
import { said, useProblem } from "../../shell/Problem.tsx";
import { Select } from "../../shell/Select.tsx";
import { SubscriptionUsage } from "./SubscriptionUsage.tsx";

const THINKING: Array<ThinkingLevel | null> = [null, "off", "low", "medium", "high", "xhigh"];

type Preferred = { model: string | null; thinking: ThinkingLevel | null };

/** `none`: what to say when no model can be used yet. `providerName`: a provider as the page names it, its id unless
 * given. */
export function ModelDefaults({ settings, none, providerName = (id) => id }: { settings?: UserSettings; none: string; providerName?(id: string): string }) {
  const api = useClient();
  const usable = useRead(MODELS);
  const [problem, setProblem] = useProblem();
  // They are the state's, which follows every window and device. One chosen here shows at once, until the state says
  // something else: this choice, saved, or a later one.
  const fromState: Preferred = { model: settings?.model ?? null, thinking: settings?.thinking ?? null };
  const stateSays = `${fromState.model} ${fromState.thinking}`;
  const [chosen, setChosen] = useState<{ patch: Partial<Preferred>; over: string } | null>(null);
  if (chosen && chosen.over !== stateSays) setChosen(null);
  const preferred: Preferred = chosen ? { ...fromState, ...chosen.patch } : fromState;
  const choose = (patch: Partial<Preferred>) => {
    setProblem(null);
    setChosen((was) => ({ patch: { ...was?.patch, ...patch }, over: stateSays }));
    api.settings(patch).catch((reason: Error) => { setChosen(null); setProblem(reason); });
  };
  const options = (usable.data?.models ?? []).map((model) => ({ value: `${model.provider}/${model.id}`, label: `${model.name} · ${providerName(model.provider)}` }));

  return (
    <>
      {problem && <p className="problem small" role="alert">{problem}</p>}
      <div className="set-rows">
        <div className="set-row">
          <span className="set-name">{t("models.default")}</span>
          <span className="set-note">{t("models.default.note")}</span>
          <span className="set-end">
            {options.length ? (
              <Select className="model-select field-select" label={t("models.default")} value={preferred.model ?? ""} onChange={(next) => choose({ model: next || null })}
                options={[
                  { value: "", label: t("models.default.engine") },
                  ...(preferred.model && !options.some((option) => option.value === preferred.model) ? [{ value: preferred.model, label: preferred.model }] : []),
                  ...options,
                ]} />
            ) : <span className="quiet small">{usable.data ? none : usable.failed ? said(usable.failed) : t("auto.loading")}</span>}
          </span>
        </div>
        <div className="set-row">
          <span className="set-name">{t("models.thinking")}</span>
          <span className="set-note">{t("models.thinking.note")}</span>
          <span className="set-end">
            <Select className="model-select field-select" label={t("models.thinking")} value={preferred.thinking ?? ""} onChange={(next) => choose({ thinking: (next || null) as ThinkingLevel | null })}
              options={THINKING.map((level) => ({ value: level ?? "", label: t(level ? `models.thinking.${level}` as Parameters<typeof t>[0] : "models.thinking.default") }))} />
          </span>
        </div>
      </div>
    </>
  );
}

/** Settings → Models on a paired device: the defaults and the usage. Who is signed in is the home node's to change. */
export function PairedModels({ settings }: { settings: UserSettings }) {
  return (
    <>
      <section className="set-section">
        <h2>{t("settings.models")}</h2>
        <p className="quiet">{t("models.onMac")}</p>
        <ModelDefaults settings={settings} none={t("models.default.none.onMac")} />
      </section>
      <SubscriptionUsage />
    </>
  );
}
