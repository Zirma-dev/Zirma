/** Drives the real Mac app when its home node is late, on a throwaway world: as after a restart of the Mac, when
 * launchd is already starting the node and it takes longer than usual; and when the node cannot start at first and
 * comes up after the app has said so. It opens real windows on this Mac and installs a launchd agent for that world
 * (removed at the end). No model is called.
 *
 *   ZIRMA_UI_DIR=<a build of the interface> node packages/desktop/test/late-node.e2e.ts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, type ElectronApplication } from "playwright-core";

const PORT = 7462;
const base = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(process.env.ZIRMA_E2E_TMP ?? tmpdir(), "zirma-late-node-e2e-"));
const label = `zirma.home-node.${createHash("sha256").update(dataDir).digest("hex").slice(0, 8)}`;
const agent = `gui/${process.getuid!()}/${label}`;
const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const appDir = fileURLToPath(new URL("..", import.meta.url));
const electronPath = (await import("electron")).default as unknown as string;

const step = (text: string) => console.log(`\n▸ ${text}`);
const ok = (text: string) => console.log(`  ✓ ${text}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor<T>(what: string, check: () => T | Promise<T>, ms: number): Promise<NonNullable<T>> {
  for (const until = Date.now() + ms; ;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for: ${what}`);
    await sleep(100);
  }
}
function launchctl(...args: string[]): string {
  try { return execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; }
}
/** The node's process, once launchd's own helper (xpcproxy) has become it. */
function nodePid(): number | null {
  const pid = /^\tpid = (\d+)$/m.exec(launchctl("print", agent))?.[1];
  if (!pid) return null;
  try { return execFileSync("/bin/ps", ["-o", "command=", "-p", pid], { encoding: "utf8" }).includes("cli.ts serve") ? Number(pid) : null; } catch { return null; }
}
const answers = () => fetch(`${base}/api/state?modules=0`, { signal: AbortSignal.timeout(1000) }).then((response) => response.ok, () => false);

/** Opens the app; what it asks or tells in a dialog is kept instead of shown. */
async function open(): Promise<ElectronApplication> {
  const app = await electron.launch({
    executablePath: electronPath, args: [appDir], timeout: 60_000,
    env: { ...process.env, ZIRMA_DATA_DIR: dataDir, ZIRMA_PORT: String(PORT) } as Record<string, string>,
  });
  await app.evaluate(({ dialog }) => {
    const told: string[] = [];
    Object.assign(globalThis, { told });
    dialog.showMessageBoxSync = ((options: { message: string }) => { told.push(options.message); return 1; }) as typeof dialog.showMessageBoxSync;
  });
  return app;
}
const told = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { told: string[] }).told);
/** The app's own connection to the home node, which its notifications come through: the main process holds it, not a window. */
const follows = (app: ElectronApplication) => {
  try { return execFileSync("/usr/sbin/lsof", ["-nP", "-a", "-p", String(app.process().pid), `-iTCP:${PORT}`], { encoding: "utf8" }).includes("ESTABLISHED"); } catch { return false; }
};
/** The main window shows Zirma, not the empty page of a load that failed. */
const drawn = async (app: ElectronApplication) => {
  const page = app.windows().find((window) => window.url().startsWith(base));
  return Boolean(page && await page.evaluate("document.querySelector('#root')?.childElementCount ?? 0").catch(() => 0));
};

let app: ElectronApplication | null = null;
const blocker = createServer((socket) => socket.destroy());
try {
  step("First open: the agent is installed and the node answers");
  app = await open();
  await waitFor("the window", () => drawn(app!), 60_000);
  assert.ok(follows(app));
  await app.close();
  ok("up, and the app follows it");

  step("After a login: launchd is starting the node, and it takes 25 seconds");
  launchctl("bootout", agent);
  await waitFor("the agent to go", () => !launchctl("print", agent), 15_000);
  launchctl("bootstrap", `gui/${process.getuid!()}`, plist);
  const pid = await waitFor("the node's process", nodePid, 10_000);
  process.kill(pid, "SIGSTOP");
  assert.equal(await answers(), false, "stopped before it could answer");
  app = await open();
  await app.evaluate(({ app: electronApp }) => { electronApp.emit("activate"); }); // the user presses its Dock icon meanwhile
  await sleep(25_000);
  assert.deepEqual(await told(app), [], "nothing is told while the node is starting");
  assert.equal(nodePid(), pid, "the node was not started anew");
  process.kill(pid, "SIGCONT");
  await waitFor("the window to draw", () => drawn(app!), 20_000);
  await waitFor("the app to follow the node", () => follows(app!), 10_000);
  assert.deepEqual(await told(app), []);
  assert.equal(nodePid(), pid);
  await app.close();
  ok("no dialog, the same node, and the window opened early shows Zirma");

  step("The port is taken: the app says the node did not start; then the port is free");
  launchctl("bootout", agent);
  await waitFor("the agent to go", () => !launchctl("print", agent), 15_000);
  await new Promise<void>((done) => blocker.listen(PORT, "127.0.0.1", done));
  const from = Date.now();
  app = await open();
  await waitFor("the app to say so", async () => (await told(app!)).length, 60_000);
  ok(`told after ${Math.round((Date.now() - from) / 1000)} s: ${(await told(app)).join(" / ")}`);
  await new Promise((done) => blocker.close(done));
  await waitFor("the node", answers, 30_000);
  await waitFor("the app to follow the node", () => follows(app!), 10_000);
  await app.evaluate(({ app: electronApp }) => { electronApp.emit("activate"); });
  await waitFor("the window to draw", () => drawn(app!), 20_000);
  assert.equal((await told(app)).length, 1, "told once");
  ok("the app found the node by itself");
  console.log("\nAll checks passed.");
} finally {
  const pid = nodePid();
  if (pid) try { process.kill(pid, "SIGCONT"); } catch { /* gone */ }
  await app?.close().catch(() => {});
  launchctl("bootout", agent);
  rmSync(plist, { force: true });
  rmSync(join(homedir(), "Library", "Logs", "Zirma", `${label}.log`), { force: true });
  await waitFor("the agent to go", () => !launchctl("print", agent), 15_000).catch(() => {});
  rmSync(dataDir, { recursive: true, force: true });
  console.log(`Removed the test launchd agent ${label} and its world.`);
}
