/** Which AI service a request goes to, for the core to know whom it lets the words go to (core account-reads.ts).
 *
 * It is read off what Pi will use, not off the provider's name: the user can point a provider at any address
 * (models.json), and sign in to the same one with a key or with a subscription, whose terms are not the same.
 */
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { AiService } from "@zirma/core";

type Model = Parameters<ModelRuntime["completeSimple"]>[0];

/** OpenRouter passes a request on to whoever runs the model. Asked with `zdr`, it does so only to those on its public list
 * of ones that keep nothing (`KEEPS_NOTHING`); with `data_collection: "deny"`, to none that learns from it
 * (openrouter.ai/docs/guides/routing/provider-selection, …/features/zdr, 2027-01-01). */
const PASSES_ON = "https://openrouter.ai";
const KEEPS_NOTHING = `${PASSES_ON}/api/v1/endpoints/zdr`;
const ASKED = { data_collection: "deny", zdr: true } as const;
const LIST_KEPT_MS = 60 * 60_000, LIST_AGAIN_MS = 60_000, LIST_WAIT_MS = 5_000;
/** Claude's token of a subscription works where its API key goes. */
const SUBSCRIPTION_KEY = /sk-ant-oat/;

const originOf = (url: string | undefined): string => { try { return new URL(url ?? "").origin; } catch { return ""; } };

const passesOn = (model: { baseUrl?: string }): boolean => originOf(model.baseUrl) === PASSES_ON;

/** The models it can run without anyone keeping the words; none while it cannot be asked. The list is public, and asking
 * for it says nothing of the user. */
let kept: { models: Promise<ReadonlySet<string>>; until: number } | null = null;
function keptNowhere(): Promise<ReadonlySet<string>> {
  if (kept && Date.now() < kept.until) return kept.models;
  const models = fetch(KEEPS_NOTHING, { signal: AbortSignal.timeout(LIST_WAIT_MS) }).then(async (answer) => {
    if (!answer.ok) throw new Error(`${KEEPS_NOTHING}: ${answer.status}`);
    const { data } = await answer.json() as { data: Array<{ model_id?: string }> };
    return new Set(data.flatMap((one) => one.model_id ?? []));
  }).catch(() => {
    if (kept === now) now.until = Date.now() + LIST_AGAIN_MS;
    return new Set<string>();
  });
  const now = { models, until: Date.now() + LIST_KEPT_MS };
  kept = now;
  return models;
}

/** `discreet`: whether its requests would be asked not to be kept, where there is a way to ask; `denies` is said of no
 * other. A model OpenRouter cannot run so is asked as ever, and is told of no account. */
export async function serviceOf(runtime: Pick<ModelRuntime, "getAuth" | "isUsingOAuth">, model: Pick<Model, "id" | "provider" | "baseUrl">, discreet = false): Promise<AiService> {
  const auth = (await runtime.getAuth(model as Model))?.auth;
  const origin = originOf(auth?.baseUrl ?? model.baseUrl);
  const subscription = runtime.isUsingOAuth(model.provider) || SUBSCRIPTION_KEY.test([auth?.apiKey, ...Object.values(auth?.headers ?? {})].join(" "));
  const denies = discreet && origin === PASSES_ON && passesOn(model) && (await keptNowhere()).has(model.id);
  return { provider: model.provider, origin, access: subscription ? "subscription" : "key", ...(denies ? { denies: true } : {}) };
}

/** A request body that asks for it. */
export function discreetPayload(payload: unknown, model: { baseUrl?: string }): unknown {
  if (!payload || typeof payload !== "object" || !passesOn(model)) return payload;
  const { provider } = payload as { provider?: unknown };
  return { ...payload, provider: { ...(provider && typeof provider === "object" ? provider : {}), ...ASKED } };
}

/** Every request of a session, while `on` says so, asks for it: its turns, and the summaries Pi makes of a long
 * conversation, which pass by the agent's own `onPayload`. */
export function askDiscreetly(runtime: Pick<ModelRuntime, "streamSimple">, on: () => boolean): void {
  const send = runtime.streamSimple.bind(runtime);
  runtime.streamSimple = (model, context, options) => send(model, context, on() ? {
    ...options, onPayload: async (payload, asked) => discreetPayload((await options?.onPayload?.(payload, asked)) ?? payload, asked),
  } : options);
}
