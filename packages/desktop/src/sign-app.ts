/** What a built app needs to open on other people's Macs (scripts/package-mac.ts --release): every piece of native code
 * in it signed with the publisher's Developer ID, in the right order and with the right entitlements, and Apple's
 * notary service saying yes. This module decides; package-mac.ts runs the commands.
 *
 * Release builds use the hardened runtime, which notarization asks for and which takes away what is not declared. The
 * entitlements are in packages/desktop/signing:
 *   app.plist     the app itself, which is also the home node and the terminal's parent: JIT (V8 needs it), the
 *                 microphone (dictation), and Apple events (a command run in the terminal, or by the assistant, may
 *                 control another app; macOS still asks the user for each one).
 *   helper.plist  the helper processes: JIT only.
 * Library validation stays on: the native modules carry the same Team ID as the app, so it loads them and no others.
 */
import { closeSync, openSync, readdirSync, readSync } from "node:fs";
import { basename, extname, join } from "node:path";

export type Entitlements = "app" | "helper";
export interface SigningTarget {
  path: string;
  /** Absent for libraries and plain tools: they run with none. */
  entitlements?: Entitlements;
}

const BUNDLE = /\.(app|framework)$/;
/** The first four bytes of 64-bit and of universal native code. */
const MACH_O = new Set([0xcffaedfe, 0xcafebabe]);

function isNativeCode(path: string): boolean {
  const file = openSync(path, "r");
  try {
    const head = Buffer.alloc(4);
    return readSync(file, head, 0, 4, 0) === 4 && MACH_O.has(head.readUInt32BE(0));
  } finally { closeSync(file); }
}

/** Everything in the app that is signed on its own, in the order to sign it: a signature covers what is inside, so the
 * inside comes first and the app last. `codesign --deep` is not used: it passes over native code under Resources, where
 * the node_modules are, and gives every piece the same entitlements. */
export function signingOrder(app: string): SigningTarget[] {
  const targets: SigningTarget[] = [];
  const visit = (folder: string, bundle: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (BUNDLE.test(entry.name)) visitBundle(path);
        else visit(path, bundle);
      // A bundle's own executable has the bundle's name, and is signed with the bundle.
      } else if (entry.isFile() && entry.name !== bundle && isNativeCode(path)) targets.push({ path });
    }
  };
  const visitBundle = (path: string) => {
    visit(path, basename(path, extname(path)));
    targets.push(path.endsWith(".framework") ? { path } : { path, entitlements: path === app ? "app" : entitlementsOf(path) });
  };
  visitBundle(app);
  return targets;
}

/** Chromium records sound in a utility process, which runs as the plain "<name> Helper"; the helpers that say their
 * kind, "(Renderer)", "(GPU)" and "(Plugin)", record nothing. */
const entitlementsOf = (helper: string): Entitlements => (/ Helper\.app$/.test(helper) ? "app" : "helper");

/** What `notarytool submit --wait --output-format json` answered. It exits 0 for a refusal too, so the status decides. */
export function notaryAnswer(output: string): { id: string; status: string; accepted: boolean } {
  const { id, status } = JSON.parse(output) as { id?: unknown; status?: unknown };
  if (typeof id !== "string" || typeof status !== "string") throw new Error(`The notary service's answer was not understood: ${output.trim()}`);
  return { id, status, accepted: status === "Accepted" };
}
