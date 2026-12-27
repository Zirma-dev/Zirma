/** Where adding a device stands (AddDevice.tsx): three steps, each of which the home node can see for itself, so the
 * guide moves on by itself and starts at the first thing still to do. */
import type { TailnetDevice, TailscaleStatus } from "@zirma/protocol";

/** What is being added: they differ in how each step is done, not in the steps. */
export const TARGETS = ["ios", "android", "computer"] as const satisfies readonly TailnetDevice["kind"][];
export type Target = (typeof TARGETS)[number];

/** 1: Tailscale on this Mac. 2: Tailscale on the other device. 3: the other device opens Zirma. */
export type Step = 1 | 2 | 3;

/** The owner's device of this kind on Tailscale: one that is on, else one that is not. */
export function theirs(tailscale: TailscaleStatus, target: Target): TailnetDevice | null {
  const all = (tailscale.devices ?? []).filter((device) => device.kind === target);
  return all.find((device) => device.online) ?? all[0] ?? null;
}

/** The step to show. `went`: the one the user went to by hand (it is a second phone; it is on, though not seen here).
 * Without Tailscale on this Mac there is nothing to go on to. */
export function stepAt(tailscale: TailscaleStatus, target: Target, went: Step | null): Step {
  if (!tailscale.running) return 1;
  return went ?? (theirs(tailscale, target)?.online ? 3 : 2);
}
