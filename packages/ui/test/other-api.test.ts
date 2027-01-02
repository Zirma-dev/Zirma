import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineModel } from "@zirma/protocol";
import { nameOf, otherApis, outOfQuota } from "../src/conversation/otherApi.ts";

const model = (name: string, more: Partial<EngineModel> = {}): EngineModel => {
  const [provider, id] = name.split("/") as [string, string];
  return { id, provider, name: id, reasoning: true, ...more };
};
const MODELS = [
  model("codex/sol", { subscription: true, engineDefault: true }),
  model("claude/opus", { subscription: true }),
  model("openai/old", { contextWindow: 200_000 }),
  model("openai/plain", { reasoning: false, contextWindow: 2_000_000 }),
  model("openai/new", { contextWindow: 1_000_000 }),
  model("deepseek/flash", { contextWindow: 128_000 }),
];
const names = (models: EngineModel[]) => models.map(nameOf);

test("only APIs are offered: no subscription, the likeliest first", () => {
  assert.deepEqual(names(otherApis(MODELS, {})), ["openai/new", "openai/old", "deepseek/flash", "openai/plain"]);
  assert.equal(names(otherApis(MODELS, { preferred: "deepseek/flash", ranOn: "codex/sol" }))[0], "deepseek/flash", "the home node's own choice");
  assert.equal(names(otherApis(MODELS, { last: "openai/plain", preferred: "deepseek/flash", ranOn: "codex/sol" }))[0], "openai/plain", "the one taken last time");
});

test("the provider that turned the turn away is not offered again, by any of its models", () => {
  assert.deepEqual(names(otherApis(MODELS, { ranOn: "openai/old" })), ["deepseek/flash"]);
  assert.deepEqual(names(otherApis(MODELS, { preferred: "deepseek/flash" })).includes("deepseek/flash"), false, "the default ran it, when the turn does not say");
});

test("with nothing but subscriptions connected there is nothing to offer", () => {
  assert.deepEqual(otherApis(MODELS.filter((one) => one.subscription), { ranOn: "codex/sol" }), []);
});

test("another API is asked about only when the model had no quota, or was too busy to say which", () => {
  const failed = (error: string) => outOfQuota({ outcome: { status: "failed", error, receipts: [] } });
  assert.deepEqual(["quota_spent", "rate_limited"].map(failed), [true, true]);
  assert.deepEqual(["sign_in_expired", "engine_unavailable", "timeout", "engine_crashed"].map(failed), [false, false, false, false]);
  assert.equal(outOfQuota({ outcome: null }), false, "a turn still going");
});
