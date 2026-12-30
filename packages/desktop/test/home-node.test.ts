import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureHomeNode, homeNodeConfig, plistFor, type Host } from "../src/home-node.ts";

const config = (env: NodeJS.ProcessEnv) => homeNodeConfig({ runtime: "/Apps/Zirma", cli: "/src/cli.ts", env });

test("a trial world of its own keeps its secrets in a file, so its node never reads the development keychain", () => {
  const trial = config({ ZIRMA_ENV: "development", ZIRMA_DATA_DIR: "/tmp/trial" });
  assert.equal(trial.env.ZIRMA_SECRETS, "file");
  assert.match(plistFor(trial), /<key>ZIRMA_SECRETS<\/key><string>file<\/string>/);
  assert.match(plistFor(trial), /<string>--data-dir<\/string>\n {4}<string>\/tmp\/trial<\/string>/);
});

test("ZIRMA_SECRETS and ZIRMA_UI_DIR reach the node when they are set", () => {
  const trial = config({ ZIRMA_DATA_DIR: "/tmp/trial", ZIRMA_SECRETS: "file", ZIRMA_UI_DIR: "/tmp/ui" });
  assert.equal(trial.env.ZIRMA_SECRETS, "file");
  assert.equal(trial.env.ZIRMA_UI_DIR, "/tmp/ui");
  assert.match(plistFor(trial), /<key>ZIRMA_UI_DIR<\/key><string>\/tmp\/ui<\/string>/);
});

test("a trial may still ask for a keychain on purpose", () => {
  assert.equal(config({ ZIRMA_DATA_DIR: "/tmp/trial", ZIRMA_SECRETS: "keychain" }).env.ZIRMA_SECRETS, "keychain");
  const named = config({ ZIRMA_DATA_DIR: "/tmp/trial", ZIRMA_KEYCHAIN_SERVICE: "Zirma Trial" });
  assert.equal(named.env.ZIRMA_SECRETS, undefined);
  assert.equal(named.env.ZIRMA_KEYCHAIN_SERVICE, "Zirma Trial");
});

test("production and the development stage's own world keep their keychains and their agents unchanged", () => {
  const production = config({ ZIRMA_ENV: "production" });
  assert.deepEqual(production.env, { ZIRMA_ENV: "production" });
  assert.equal(production.label, "zirma.home-node");
  assert.equal(production.port, 7480);
  assert.doesNotMatch(plistFor(production), /ZIRMA_SECRETS|--data-dir/);
  const development = config({});
  assert.deepEqual(development.env, { ZIRMA_ENV: "development" });
  assert.equal(development.label, "zirma.home-node.dev");
  assert.equal(development.port, 7491);
});

/** A Mac with one agent on it, on a clock of its own. `answersAt`: when a node started by launchd answers, counted
 * from its start; `exitsAfter`: it exits instead, and launchd starts it again ten seconds after its last start. */
function mac(world: { file?: string | null; loadedAt?: number; heldUntil?: number; answersAt?: number; exitsAfter?: number; hangs?: boolean }) {
  let now = 0;
  let file = world.file ?? null;
  let loadedAt = world.loadedAt ?? null;
  let hangs = world.hangs ?? false;
  const calls: string[] = [];
  // launchd holds agents back until some time after a login (heldUntil).
  const startedAt = () => Math.max(loadedAt!, world.heldUntil ?? loadedAt!);
  const runs = () => now < startedAt() ? 0 : world.exitsAfter === undefined ? 1 : 1 + Math.floor((now - startedAt()) / Math.max(world.exitsAfter, 10_000));
  const host: Host = {
    launchctl: (verb) => {
      if (verb !== "print") calls.push(verb);
      if (verb === "print") return loadedAt === null ? { ok: false, output: "Could not find service" } : { ok: true, output: `gui/501/x = {\n\tstate = running\n\truns = ${runs()}\n}\n` };
      if (verb === "bootout") loadedAt = null;
      if (verb === "bootstrap") { loadedAt = now; hangs = false; }
      return { ok: true, output: "" };
    },
    readAgent: () => file,
    writeAgent: (_label, plist) => { calls.push("write"); file = plist; },
    healthy: async () => loadedAt !== null && !hangs && world.exitsAfter === undefined && now >= startedAt() + (world.answersAt ?? 0),
    now: () => now,
    pause: async (ms) => { now += ms; },
  };
  return { host, calls, elapsed: () => now };
}
const node = config({ ZIRMA_DATA_DIR: "/tmp/trial" });
const known = plistFor(node);

test("right after a login: launchd holds the node back and the disk is slow, and the app waits without starting it anew", async () => {
  // As on 2026-12-28: held for 5.5 s, then 15 s to start.
  const login = mac({ file: known, loadedAt: 0, heldUntil: 5_500, answersAt: 15_500 });
  assert.equal(await ensureHomeNode(node, login.host), "launchd");
  assert.deepEqual(login.calls, ["kickstart"], "the node launchd is starting is never booted out");
  assert.ok(login.elapsed() >= 21_000 && login.elapsed() < 22_000);
});

test("a node that answers with the agent it was given is left alone", async () => {
  const running = mac({ file: known, loadedAt: 0 });
  assert.equal(await ensureHomeNode(node, running.host), "launchd");
  assert.deepEqual(running.calls, []);
});

test("a changed agent is loaded again, and a slow node is waited for then too", async () => {
  const updated = mac({ file: known.replace("/Apps/Zirma", "/Old/Zirma"), loadedAt: 0, answersAt: 60_000 });
  assert.equal(await ensureHomeNode(node, updated.host), "launchd");
  assert.deepEqual(updated.calls, ["write", "bootout", "bootstrap"]);
});

test("a node that keeps exiting is told once launchd has started it for the third time, not after two minutes", async () => {
  const fresh = mac({ exitsAfter: 1_000 });
  await assert.rejects(ensureHomeNode(node, fresh.host), /did not start\. See its log: .*\.log/);
  assert.ok(fresh.elapsed() < 30_000, `${fresh.elapsed()} ms`);
  const again = mac({ file: known, loadedAt: 0, exitsAfter: 1_000 });
  await assert.rejects(ensureHomeNode(node, again.host), /did not start/);
  assert.deepEqual(again.calls, ["kickstart"], "loading it again would not help");
});

test("a node that hangs is replaced by a new one after the wait", async () => {
  const hung = mac({ file: known, loadedAt: 0, hangs: true });
  assert.equal(await ensureHomeNode(node, hung.host), "launchd");
  assert.deepEqual(hung.calls, ["kickstart", "write", "bootout", "bootstrap"]);
});
