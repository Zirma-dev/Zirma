/** Which connected APIs could answer a turn instead of the model that would not (useOtherApi.tsx), and when that is asked. */
import type { EngineModel, Run } from "@zirma/protocol";

/** The model turned it away for want of quota, or was too busy to say which: another may well answer. */
export const outOfQuota = ({ outcome }: Pick<Run, "outcome">) => outcome?.error === "quota_spent" || outcome?.error === "rate_limited";

export const nameOf = (model: EngineModel) => `${model.provider}/${model.id}`;

/** The models that do not draw on a subscription, from any provider but the one that turned the turn away (its other
 * models share the same quota), likeliest first: the one the user took last time, the home node's own choice, then those
 * that think, with the largest context. `ranOn`: what the turn ran on, `provider/id`; without it, the default ran it. */
export function otherApis(models: readonly EngineModel[], { ranOn, last, preferred }: { ranOn?: string | null; last?: string | null; preferred?: string | null }): EngineModel[] {
  const engineDefault = models.find((model) => model.engineDefault);
  const ran = ranOn ?? preferred ?? (engineDefault && nameOf(engineDefault));
  const refused = ran?.slice(0, ran.indexOf("/"));
  const rank = (model: EngineModel) => (nameOf(model) === last ? 0 : nameOf(model) === preferred ? 1 : model.engineDefault ? 2 : model.reasoning ? 3 : 4);
  return models.filter((model) => !model.subscription && model.provider !== refused)
    .sort((a, b) => rank(a) - rank(b) || (b.contextWindow ?? 0) - (a.contextWindow ?? 0));
}
