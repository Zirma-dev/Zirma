/** The Tailscale already installed on this machine, driven through its CLI (docs/research/remote-access.md, option A).
 * Zirma only ever touches its own HTTPS port in the Serve config; the user's other Serve entries stay as they are.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { TailnetDevice, TailscaleStatus } from "@zirma/protocol";

/** Runs the CLI; resolves with stdout, rejects with a `CliError` (tests swap it). */
export type Runner = (args: string[]) => Promise<string>;

/** The CLI failed: its message is stderr, and `stdout` is what it had said until then. */
export class CliError extends Error {
  override readonly name = "CliError";
  readonly stdout: string;
  constructor(message: string, stdout = "") { super(message); this.stdout = stdout; }
}

/** The tailnet has never served HTTPS: its owner allows it once, at `url`. */
export class ServeNotEnabled extends Error {
  override readonly name = "ServeNotEnabled";
  readonly url: string;
  constructor(url: string) { super("Tailscale has to allow HTTPS addresses first"); this.url = url; }
}

/** The page the CLI names when something has to be allowed first (tailscale: cmd/tailscale/cli/serve_legacy.go,
 * enableFeatureInteractive). It prints the address and then either exits as if all were well or waits, without end,
 * for the owner to have been there. */
const ENABLE_URL = /https:\/\/login\.tailscale\.com\/f\/\S+(?=\s)/;

const CANDIDATES = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
];

export function findTailscale(): string | null {
  return CANDIDATES.find((path) => existsSync(path)) ?? null;
}

export function cliRunner(binary: string): Runner {
  return (args) => new Promise((resolve, reject) => {
    const child = execFile(binary, args, { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new CliError((stderr || error.message).trim().split("\n").slice(0, 3).join(" "), stdout));
      else resolve(stdout);
    });
    // It named the page and waits for the owner: nothing more to hear.
    let said = "";
    child.stdout?.on("data", (chunk: string | Buffer) => { said += chunk; if (ENABLE_URL.test(said)) child.kill(); });
  });
}

interface StatusJson {
  BackendState?: string;
  Self?: { DNSName?: string; UserID?: number };
  Peer?: Record<string, { DNSName?: string; HostName?: string; UserID?: number; OS?: string; Online?: boolean }> | null;
  User?: Record<string, { LoginName?: string }>;
}
interface ServeJson {
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  TCP?: Record<string, unknown>;
}

const KINDS: Record<string, TailnetDevice["kind"]> = { ios: "ios", android: "android", macos: "computer", windows: "computer", linux: "computer" };

/** The owner's other devices that could open Zirma. Other people's (shared into the tailnet) are left out: they are
 * refused anyway. Named by the tailnet, since an iPhone calls itself "localhost". */
function othersOf(status: StatusJson): TailnetDevice[] {
  return Object.values(status.Peer ?? {}).flatMap((peer) => {
    const kind = KINDS[(peer.OS ?? "").toLowerCase()];
    if (!kind || peer.UserID !== status.Self?.UserID) return [];
    return [{ name: peer.DNSName?.split(".")[0] || peer.HostName || kind, kind, online: peer.Online === true }];
  });
}

export class Tailscale {
  readonly #run: Runner | null;
  constructor(run: Runner | null) { this.#run = run; }

  async status(): Promise<TailscaleStatus> {
    if (!this.#run) return { installed: false, running: false, dnsName: null, owner: null };
    try {
      const status = JSON.parse(await this.#run(["status", "--json"])) as StatusJson;
      const running = status.BackendState === "Running";
      const dnsName = status.Self?.DNSName?.replace(/\.$/, "") || null;
      const owner = status.Self?.UserID !== undefined ? status.User?.[String(status.Self.UserID)]?.LoginName ?? null : null;
      return { installed: true, running, dnsName: running ? dnsName : null, owner, devices: running ? othersOf(status) : [] };
    } catch (error) {
      return { installed: true, running: false, dnsName: null, owner: null, error: (error as Error).message };
    }
  }

  /** What this machine's Serve sends to port `port`'s root, or null when that port is free. */
  async servedAt(dnsName: string, port: number): Promise<string | null | "other"> {
    const config = JSON.parse((await this.#cli(["serve", "status", "--json"])) || "{}") as ServeJson;
    const web = config.Web?.[`${dnsName}:${port}`];
    if (web) {
      const handlers = Object.entries(web.Handlers ?? {});
      return handlers.length === 1 && handlers[0][0] === "/" && handlers[0][1].Proxy ? handlers[0][1].Proxy : "other";
    }
    return config.TCP?.[String(port)] ? "other" : null;
  }

  /** Points HTTPS port `port` (tailnet only) at `target`, in the background so it survives this process. Fails with
   * `ServeNotEnabled` when the tailnet's owner has to allow HTTPS first. */
  async serve(port: number, target: string): Promise<void> {
    let said: string;
    let failed: unknown = null;
    try {
      said = await this.#cli(["serve", "--bg", `--https=${port}`, target]);
    } catch (error) {
      failed = error;
      said = error instanceof CliError ? error.stdout : "";
    }
    const url = ENABLE_URL.exec(`${said}\n`)?.[0];
    if (url) throw new ServeNotEnabled(url);
    if (failed) throw failed;
  }

  async unserve(port: number): Promise<void> {
    await this.#cli(["serve", `--https=${port}`, "off"]);
  }

  #cli(args: string[]): Promise<string> {
    if (!this.#run) return Promise.reject(new Error("Tailscale is not installed"));
    return this.#run(args);
  }
}
