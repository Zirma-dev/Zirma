/** What an account is called to a model whose service may be told nothing of it (src/aliases.ts). Made-up addresses. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountAliases } from "../src/aliases.ts";
import type { ModuleServices } from "../src/index.ts";

const services = (...accounts: Array<{ email: string; unlisted?: true }>) => ({ googleAi: { accounts: () => accounts } }) as unknown as ModuleServices;

test("the address is nowhere in what is told, however it is written, and comes back in what the model gives a tool", () => {
  const { hide, reveal } = accountAliases(services({ email: "ann@example.com", unlisted: true }, { email: "joann@example.com", unlisted: true }));
  const told = "Lunch [google:ann@example.com/ann%40example.com/e1], for JoAnn@Example.com and joann%40example.com";
  assert.equal(hide(told), "Lunch [google:google-account-1/google-account-1/e1], for google-account-2 and google-account-2");
  assert.deepEqual(reveal({ event: "google:google-account-1/c/e1", to: ["Google-Account-2"], count: 2, none: null }), { event: "google:ann@example.com/c/e1", to: ["joann@example.com"], count: 2, none: null });
  assert.equal(reveal("google-account-12 and google-account-3"), "google-account-12 and google-account-3", "no account goes by these");
});

test("nor is what a mailbox goes by before the user names it; a name they gave, and other words, stay", () => {
  const { hide } = accountAliases(services({ email: "ann@garden.example", unlisted: true }));
  assert.equal(hide("Mailboxes: ann <ann@garden.example>"), "Mailboxes: <google-account-1>");
  assert.equal(hide("garden <ann@garden.example>"), "<google-account-1>");
  assert.equal(hide("Home <ann@garden.example>, and ann likes the garden"), "Home <google-account-1>, and ann likes the garden");
});

test("an account read through a client of the user's own keeps its address, and keeps its place in the count", () => {
  const { hide, reveal } = accountAliases(services({ email: "own@example.com" }, { email: "ann@example.com", unlisted: true }));
  assert.equal(hide("own@example.com, ann@example.com"), "own@example.com, google-account-2");
  assert.equal(reveal("google-account-1, google-account-2"), "google-account-1, ann@example.com");
  const none = accountAliases(services({ email: "own@example.com" }));
  assert.equal(none.hide("own@example.com"), "own@example.com");
  assert.equal(none.reveal("google-account-1"), "google-account-1");
});
