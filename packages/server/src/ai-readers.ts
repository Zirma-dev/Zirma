/** The AI services that may be told what Zirma's own Google client reads (docs/design/google-mcp.md §3).
 *
 * Google lets an app give a user's data only to an AI service that does not learn from it. Each one here was read up on:
 * `terms` is where it says so, `checked` when that was read. One goes on the list only after the same, and only as it is
 * asked there: another way in to the same service (a subscription, a free tier) has terms of its own. A subscription
 * that learns unless its user turns that off counts once they have said they did (Settings → Accounts): Zirma cannot see
 * it. A user's own client is not held to the list: that is their own project, and they are told once in the same place.
 */
import { noteAccountRead, type AiService, type ReadersGuard, type World } from "@zirma/core";
import type { AiReader } from "./google-service.ts";
import type { GoogleConnections } from "./google.ts";

/** `turnOff`: it learns from what it is told unless the user turns this setting of its own off, at this address. */
export const AI_READERS: ReadonlyArray<AiService & { name: string; terms: string; checked: string; turnOff?: { setting: string; at: string } }> = [
  { name: "Anthropic API", provider: "anthropic", origin: "https://api.anthropic.com", access: "key", terms: "https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training", checked: "2027-01-01" },
  { name: "OpenAI API", provider: "openai", origin: "https://api.openai.com", access: "key", terms: "https://openai.com/policies/how-your-data-is-used-to-improve-model-performance/", checked: "2027-01-01" },
  { name: "xAI API", provider: "xai", origin: "https://api.x.ai", access: "key", terms: "https://docs.x.ai/docs/resources/faq-api/security", checked: "2027-01-01" },
  // Hands a request on; it counts only for a model it can run where nothing is kept, each request asking for that
  // (engine-pi service.ts). Who runs them is public: https://openrouter.ai/api/v1/endpoints/zdr.
  { name: "OpenRouter", provider: "openrouter", origin: "https://openrouter.ai", access: "key", denies: true, terms: "https://openrouter.ai/docs/guides/features/zdr", checked: "2027-01-01" },
  // The sign-in of Codex, whose use the plan's own setting covers. Nothing is said of the other one ("Sign in with ChatGPT").
  { name: "ChatGPT", provider: "openai-codex", origin: "https://chatgpt.com", access: "subscription", turnOff: { setting: "Improve the model for everyone", at: "https://chatgpt.com/#settings/DataControls" }, terms: "https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan", checked: "2027-01-01" },
];

/** Whom a run may tell, for the core. */
export const readersGuard = (google: () => Pick<GoogleConnections, "status" | "trainingOff"> | null): ReadersGuard => ({
  get readers() {
    const off = google()?.trainingOff() ?? {};
    return AI_READERS.filter((one) => !one.turnOff || off[one.provider]);
  },
  on() {
    const status = google()?.status();
    return status?.client.source === "built-in" && status.accounts.some((account) => !!account.ai?.capabilities.length);
  },
});

/** A run's model as the reader of what is asked of Google: what it is told of an account is noted on its conversation. */
export const runReader = (world: World, listed: boolean): AiReader => ({ listed, reads: (account, guarded) => noteAccountRead(world, account, guarded) });
