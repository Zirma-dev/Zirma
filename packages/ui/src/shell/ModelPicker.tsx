import type { EngineModel } from "@zirma/protocol";
import { MODELS } from "../coreReads.ts";
import { useRead } from "../useRead.ts";
import { Logo, modelMark } from "../brand/Logo.tsx";
import { t } from "../i18n/index.ts";
import { Icon } from "./icons.tsx";
import { Select, type Choice } from "./Select.tsx";

/** A null choice follows the home node's preference, then the engine's own default. `guarded`: the conversation was told
 * what only some AI services may hear of, so the models of the others cannot be picked for it. */
export function ModelPicker({ model, preferred, onChange, disabled, guarded }: {
  model: string | null; preferred?: string | null; onChange(model: string | null): void; disabled?: boolean; guarded?: boolean;
}) {
  // The one list of models (coreReads.ts), read again when the window comes back: one signed in elsewhere shows.
  const read = useRead(MODELS);
  const models: EngineModel[] = read.data?.models ?? [];
  const status = read.data ? "ready" : read.failed ? "failed" : "loading";

  const idOf = (item: EngineModel) => `${item.provider}/${item.id}`;
  const engineDefault = models.find((item) => item.engineDefault);
  const fallback = preferred ?? (engineDefault ? idOf(engineDefault) : undefined);
  const defaultName = models.find((item) => idOf(item) === fallback)?.name ?? fallback?.split("/").slice(1).join("/");
  const defaultLabel = defaultName ? `${t("conv.defaultModel")} · ${defaultName}` : t("conv.defaultModel");
  const barred = (item: EngineModel | undefined) => !!guarded && item?.listed === false;
  const options: Choice[] = [{ value: "", label: defaultLabel, short: defaultName, disabled: barred(models.find((item) => idOf(item) === fallback)) }];
  for (const item of models) {
    const input = item.supportsImages === undefined ? "" : ` · ${t(item.supportsImages ? "model.images" : "model.textOnly")}`;
    options.push({ value: idOf(item), label: `${item.name} · ${item.provider}${input}`, short: item.name, disabled: barred(item) });
  }
  if (models.some(barred)) options.push({ value: "guarded", label: t("conv.guarded"), disabled: true });
  if (model && !options.some((option) => option.value === model)) options.push({ value: model, label: model });
  if (status === "failed") options.push({ value: "retry", label: t("conv.retryModels") });
  else if (!models.length) options.push({ value: "status", label: t(status === "loading" ? "auto.loading" : "conv.noModels"), disabled: true });

  const mark = modelMark(model ?? fallback ?? null);
  return <Select className="pick model-picker" label={t("conv.model")} value={model ?? ""} options={options} disabled={disabled}
    icon={mark ? <Logo name={mark} /> : <Icon name="model" />}
    onChange={(value) => { if (value === "retry") void read.again(); else onChange(value || null); }} />;
}
