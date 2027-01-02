/** What an account is called to a model whose service may be told nothing of it (docs/design/google-mcp.md §3). Google
 * says who the user is as much as what they have: the address is in an event's id, a calendar's or a mailbox's name, the
 * words of a proposal. To such a service each account is `google-account-1` and so on, in everything it is told; where
 * it gives one of those back, the tool is handed the address. */
import type { ModuleServices } from "./index.ts";

export interface Aliases {
  /** Nothing of the address in what is told. */
  hide(text: string): string;
  /** What the model gave a tool, with the addresses in it again. */
  reveal<T>(given: T): T;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME = /google-account-(\d+)(?!\d)/gi;

/** `services`: as a model that is not on the list finds them. An account read through a client of the user's own is no
 * part of this, and keeps its address. */
export function accountAliases(services: ModuleServices): Aliases {
  const accounts = (services.googleAi?.accounts() ?? []).map(({ email, unlisted }) => (unlisted ? email : null));
  // The longest first: one address can end with another.
  const hidden = accounts.flatMap((email, at) => (email ? [{ email, name: `google-account-${at + 1}` }] : [])).sort((a, b) => b.email.length - a.email.length);
  const found = hidden.length ? new RegExp(hidden.flatMap(({ email }) => [escaped(email), escaped(encodeURIComponent(email))]).join("|"), "gi") : null;
  // What a mailbox goes by until the user names it is a part of its address (protocol `mailboxNames`), said before it.
  const parts = hidden.map(({ email }) => {
    const at = email.lastIndexOf("@");
    return new RegExp(`(?<![^\\s(])(?:${escaped(email.slice(0, at))}|${escaped(email.slice(at + 1).split(".")[0]!)}) (?=<${escaped(email)}>)`, "gi");
  });
  const nameOf = new Map(hidden.flatMap(({ email, name }) => [[email.toLowerCase(), name], [encodeURIComponent(email).toLowerCase(), name]]));
  const back = (text: string) => text.replace(NAME, (name, at: string) => accounts[Number(at) - 1] ?? name);
  const reveal = (given: unknown): unknown => {
    if (typeof given === "string") return back(given);
    if (Array.isArray(given)) return given.map(reveal);
    return given && typeof given === "object" ? Object.fromEntries(Object.entries(given).map(([key, value]) => [key, reveal(value)])) : given;
  };
  return {
    hide: (text) => (found ? parts.reduce((said, part) => said.replace(part, ""), text).replace(found, (one) => nameOf.get(one.toLowerCase())!) : text),
    reveal: <T>(given: T) => (hidden.length ? reveal(given) as T : given),
  };
}
