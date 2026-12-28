/** Keeps the home node running as a launchd user agent, independent of this
 * app: closing windows or quitting the app never stops Zirma's work, and the
 * node starts again at login. The app's own runtime runs it (Electron as
 * Node), so nothing else needs to be installed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { agentLabelFor, portFor } from "@zirma/core/stage";

export interface HomeNodeConfig {
  label: string;
  /** The agents this world ran under before the renames (Isocline, Alfred): retired before this one starts. */
  legacyLabels: string[];
  port: number;
  /** Absent: the stage's own directory (core stage.ts). */
  dataDir?: string;
  /** The executable that runs the node (this app's binary, as Node). */
  runtime: string;
  /** packages/server/src/cli.ts */
  cli: string;
  logFile: string;
  /** Passed through to the node, e.g. ZIRMA_AWAY_MINUTES, ZIRMA_SECRETS. */
  env: Record<string, string>;
}

export function homeNodeConfig(options: { runtime: string; cli: string; env: NodeJS.ProcessEnv }): HomeNodeConfig {
  const dataDir = options.env.ZIRMA_DATA_DIR || undefined;
  // Production and development each have their own agent (core stage.ts); a world elsewhere gets one of its own too.
  const label = dataDir ? `zirma.home-node.${createHash("sha256").update(dataDir).digest("hex").slice(0, 8)}` : agentLabelFor(options.env);
  // The node decides its stage from this, as the app did: the agent must not fall back to another one.
  const env: Record<string, string> = { ZIRMA_ENV: options.env.ZIRMA_ENV === "production" ? "production" : "development" };
  if (options.env.ZIRMA_AWAY_MINUTES) env.ZIRMA_AWAY_MINUTES = options.env.ZIRMA_AWAY_MINUTES;
  if (options.env.ZIRMA_KEYCHAIN_SERVICE) env.ZIRMA_KEYCHAIN_SERVICE = options.env.ZIRMA_KEYCHAIN_SERVICE;
  if (options.env.ZIRMA_BUILD) env.ZIRMA_BUILD = options.env.ZIRMA_BUILD;
  // A trial build of the interface (AGENTS.md), so the node serves it rather than this checkout's dist.
  if (options.env.ZIRMA_UI_DIR) env.ZIRMA_UI_DIR = options.env.ZIRMA_UI_DIR;
  // A development world of its own is a trial: its secrets go in its own secrets.json, never a keychain, so it cannot
  // read the development keychain's real model keys. ZIRMA_SECRETS decides when set; ZIRMA_KEYCHAIN_SERVICE asks for a
  // keychain on purpose. Production, and the development stage's own world, keep their keychains.
  const trial = dataDir && env.ZIRMA_ENV === "development" && !options.env.ZIRMA_KEYCHAIN_SERVICE;
  const secrets = options.env.ZIRMA_SECRETS || (trial ? "file" : undefined);
  if (secrets) env.ZIRMA_SECRETS = secrets;
  return {
    label,
    legacyLabels: ["isocline.", "alfred."].map((name) => label.replace(/^zirma\./, name)),
    port: portFor(options.env),
    dataDir,
    runtime: options.runtime,
    cli: options.cli,
    logFile: join(homedir(), "Library", "Logs", "Zirma", `${label}.log`),
    env,
  };
}

const plistPath = (label: string) => join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const domain = () => `gui/${process.getuid!()}`;

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function plistFor(config: HomeNodeConfig): string {
  const args = [config.runtime, config.cli, "serve", "--port", String(config.port), ...(config.dataDir ? ["--data-dir", config.dataDir] : [])];
  const env = { ELECTRON_RUN_AS_NODE: "1", PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin", ...config.env };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(config.label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${xml(arg)}</string>`).join("\n")}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([key, value]) => `    <key>${xml(key)}</key><string>${xml(value)}</string>`).join("\n")}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(config.logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(config.logFile)}</string>
</dict>
</plist>
`;
}

/** Stops and removes the agents this world ran under before the renames (`isocline.home-node`, `alfred.home-node`,
 * and their development and elsewhere variants), so the new one is the only home node on it. Synchronous: the Mac app
 * calls it before it moves the old folders (rename.ts) and before anything opens a file in them. Waits briefly for an
 * old node to let go; its lock file would stop the new one anyway if it had not. Returns whether there was one. */
export function retireLegacyAgent(config: HomeNodeConfig): boolean {
  let retired = false;
  for (const label of config.legacyLabels) {
    const path = plistPath(label);
    const loaded = launchctl("print", `${domain()}/${label}`).ok;
    if (!loaded && !existsSync(path)) continue;
    if (loaded) launchctl("bootout", `${domain()}/${label}`);
    rmSync(path, { force: true });
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let waited = 0; waited < 10_000 && launchctl("print", `${domain()}/${label}`).ok; waited += 200) Atomics.wait(pause, 0, 0, 200);
    retired = true;
  }
  return retired;
}

/** Whether an Zirma home node answers on the port. */
export async function healthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/state?modules=0`, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.json() as { protocol?: number }).protocol === 1;
  } catch {
    return false;
  }
}

function launchctl(...args: string[]): { ok: boolean; output: string } {
  try {
    return { ok: true, output: execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (error) {
    return { ok: false, output: String((error as { stderr?: string }).stderr ?? error) };
  }
}

/** What starting the node needs of this Mac: launchd, the agent's file, the node's answer and the clock. A test puts
 * its own here. */
export interface Host {
  launchctl(...args: string[]): { ok: boolean; output: string };
  readAgent(label: string): string | null;
  writeAgent(label: string, plist: string): void;
  healthy(port: number): Promise<boolean>;
  now(): number;
  pause(ms: number): Promise<void>;
}

const thisMac: Host = {
  launchctl,
  readAgent: (label) => existsSync(plistPath(label)) ? readFileSync(plistPath(label), "utf8") : null,
  writeAgent: (label, plist) => {
    mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
    mkdirSync(join(homedir(), "Library", "Logs", "Zirma"), { recursive: true });
    writeFileSync(plistPath(label), plist, { mode: 0o644 });
  },
  healthy,
  now: () => Date.now(),
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const isLoaded = (config: HomeNodeConfig, host: Host = thisMac) => host.launchctl("print", `${domain()}/${config.label}`).ok;

async function waitUntil(check: () => Promise<boolean>, ms: number, host: Host): Promise<boolean> {
  const until = host.now() + ms;
  while (host.now() < until) {
    if (await check()) return true;
    await host.pause(300);
  }
  return check();
}

/** How long a node that is starting is waited for. Right after a login launchd holds every agent back for some
 * seconds, and the disk is cold and busy: 21 seconds were seen (2026-12-28), and a world's migrations come on top. */
const START_LIMIT_MS = 120_000;
/** launchd starts a node that exited again, ten seconds after its last start. The third start in one wait means it
 * does not stay up, and waiting longer changes nothing. */
const STARTS_TO_GIVE_UP = 3;

/** How often launchd has started the agent since it was loaded; 0 when launchd does not say. */
function startsOf(config: HomeNodeConfig, host: Host): number {
  const printed = host.launchctl("print", `${domain()}/${config.label}`);
  return Number(printed.ok && /^\truns = (\d+)$/m.exec(printed.output)?.[1]) || 0;
}

/** Waits for a node launchd is starting: `up` once it answers, `exits` when it keeps exiting, `silent` when it has
 * said nothing for the whole of START_LIMIT_MS. `before`: how often launchd had started it when the wait began. */
async function waitForStart(config: HomeNodeConfig, before: number, host: Host): Promise<"up" | "exits" | "silent"> {
  const until = host.now() + START_LIMIT_MS;
  for (let look = 1; ; look++) {
    if (await host.healthy(config.port)) return "up";
    // Asked every tenth time, about every three seconds: each question is a process of its own.
    if (look % 10 === 0 && startsOf(config, host) - before >= STARTS_TO_GIVE_UP) return "exits";
    if (host.now() >= until) return "silent";
    await host.pause(300);
  }
}

export type HomeNodeMode = "launchd" | "external";

/** Makes sure a home node answers. Uses one that is already running (for
 * example `npm start`) rather than starting a second on the same world.
 */
export async function ensureHomeNode(config: HomeNodeConfig, host: Host = thisMac): Promise<HomeNodeMode> {
  const agent = `${domain()}/${config.label}`;
  const failed = () => new Error(`The home node did not start. See its log: ${config.logFile}`);
  const plist = plistFor(config);
  const unchanged = host.readAgent(config.label) === plist;
  const loaded = isLoaded(config, host);
  if (await host.healthy(config.port)) {
    if (!loaded) return "external";
    if (unchanged) return "launchd";
    // A changed agent (the app moved or was updated, or the node used to run from a source tree) is loaded again
    // now: launchd keeps the definition it loaded, so the node would otherwise go on running the old code. Runs
    // survive a restart (leases), so nothing is lost.
  } else if (loaded && unchanged) {
    // At a login launchd starts the node by itself, at the same time as this app: loading the agent again would stop
    // it halfway and begin anew. kickstart starts one that is not running and leaves a running one alone.
    const before = startsOf(config, host);
    host.launchctl("kickstart", agent);
    const outcome = await waitForStart(config, before, host);
    if (outcome === "up") return "launchd";
    if (outcome === "exits") throw failed();
    // Running all this time without a word: it hangs, and a new one takes its place.
  }
  host.writeAgent(config.label, plist);
  if (loaded) {
    host.launchctl("bootout", agent);
    // bootout returns before launchd has let go of the agent; loading it again before then fails (error 5).
    await waitUntil(async () => !isLoaded(config, host), 10_000, host);
  }
  const bootstrapped = host.launchctl("bootstrap", domain(), plistPath(config.label));
  if (!bootstrapped.ok) throw new Error(`launchctl could not start the home node: ${bootstrapped.output.trim()}`);
  // Loaded just now, launchd counts its starts from nothing.
  if (await waitForStart(config, 0, host) !== "up") throw failed();
  return "launchd";
}

/** Stops the node and keeps it stopped until the next ensure or login. */
export function stopHomeNode(config: HomeNodeConfig): void {
  launchctl("bootout", `${domain()}/${config.label}`);
}

export async function restartHomeNode(config: HomeNodeConfig): Promise<void> {
  if (isLoaded(config)) {
    launchctl("kickstart", "-k", `${domain()}/${config.label}`);
    await waitUntil(() => healthy(config.port), 20_000, thisMac);
  } else {
    await ensureHomeNode(config);
  }
}
