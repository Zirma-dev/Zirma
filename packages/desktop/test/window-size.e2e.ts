/** The real Mac app's window, on a throwaway world: it opens at the default size, shrunk to the screen, the first time;
 * at the size and place it was left at after that, zoomed or in full screen too, and wide enough to lie over Stage
 * Manager's strip (turn that on to see that part tried); closed and called back, it is where it was; and Settings → General → Default window
 * size makes it another size at once, which is also what it opens at once nothing is remembered. It opens real windows
 * on this Mac and takes the screen for a few seconds at the end (full screen). Its home node is this script's own, so
 * no launchd agent is installed; no model is called.
 *
 *   ZIRMA_UI_DIR=<a build of the interface> node packages/desktop/test/window-size.e2e.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";
import { fitted, resized, WINDOW_SIZES } from "../src/window-size.ts";

const PORT = 7464; // its ingress, ten above, is 7474
const base = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(process.env.ZIRMA_E2E_TMP ?? tmpdir(), "zirma-window-size-e2e-"));
const env = { ...process.env, ZIRMA_DATA_DIR: dataDir, ZIRMA_PORT: String(PORT), ZIRMA_SECRETS: "file" } as Record<string, string>;
const electronPath = (await import("electron")).default as unknown as string;

const ok = (text: string) => console.log(`  ✓ ${text}`);
async function waitFor<T>(what: string, check: () => T | Promise<T>, ms = 8000): Promise<NonNullable<T>> {
  for (const until = Date.now() + ms; ;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let app: ElectronApplication | null = null;
/** Opens the app and waits until its window is on the screen with Zirma in it. */
async function open(): Promise<Page> {
  app = await electron.launch({ executablePath: electronPath, args: [fileURLToPath(new URL("..", import.meta.url))], timeout: 60_000, env });
  const page = await waitFor("the window", () => app!.windows().find((window) => window.url().startsWith(base)));
  await page.locator("main.page").waitFor();
  await waitFor("the window to show", () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
  return page;
}
const quit = async () => { await app?.close(); app = null; };
const look = () => app!.evaluate(({ BrowserWindow, screen }) => {
  const window = BrowserWindow.getAllWindows()[0], bounds = window.getBounds();
  return { bounds, area: screen.getDisplayMatching(bounds).workArea, primary: screen.getPrimaryDisplay().workArea, full: window.isFullScreen(), zoomed: window.isMaximized() };
});
/** Long enough for macOS to have moved the window, were it to. */
const still = () => new Promise((resolve) => setTimeout(resolve, 700));
const place = (bounds: { x: number; y: number; width: number; height: number }) => app!.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0].setBounds(to), bounds);

const node = spawn(process.execPath, [fileURLToPath(new URL("../../server/src/cli.ts", import.meta.url)), "serve"], { env, stdio: "ignore" });
try {
  await waitFor("the home node", () => fetch(`${base}/api/state?modules=0`).then((response) => response.ok, () => false), 30_000);
  await fetch(`${base}/api/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: crypto.randomUUID(), patch: { locale: "en", firstRunAt: new Date().toISOString() } }) });

  await open();
  await still();
  const first = await look();
  assert.deepEqual(first.bounds, resized(first.primary, "standard", first.primary), "in the middle of the screen");
  ok(`the first time: ${first.bounds.width} × ${first.bounds.height}`);

  const left = { x: first.primary.x + 40, y: first.primary.y + 30, width: 1010, height: 700 };
  await place(left);
  await quit();
  let page = await open();
  await still();
  assert.deepEqual((await look()).bounds, left);
  ok("opened again: the size and place it was left at");

  // As wide as the screen has room for: Stage Manager would have it narrower.
  const wide = { x: first.primary.x + 20, y: first.primary.y + 30, width: first.primary.width - 40, height: first.primary.height - 60 };
  await place(wide);
  for (let again = 0; again < 2; again++) {
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await waitFor("the window to hide", async () => !(await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())));
    await app!.evaluate(({ app: electronApp }) => { electronApp.emit("activate"); });
    await still();
    assert.deepEqual((await look()).bounds, wide);
  }
  await quit();
  page = await open();
  await still();
  assert.deepEqual((await look()).bounds, wide);
  ok("a wide one: the same after closing and calling it back, twice, and after opening the app again");

  const choose = async (name: string) => {
    await page.goto(`${base}/#p=core.settings`);
    await page.getByRole("radiogroup", { name: "Default window size" }).getByRole("radio", { name, exact: true }).click();
  };
  await choose("Large");
  const large = fitted(WINDOW_SIZES.large, first.primary);
  await waitFor("the window to take the large size", async () => { const { bounds } = await look(); return bounds.width === large.width && bounds.height === large.height; });
  await page.locator(".set-note", { hasText: `${large.width} × ${large.height}` }).waitFor();
  const { bounds, area } = await look();
  assert.ok(bounds.x >= area.x && bounds.y >= area.y && bounds.x + bounds.width <= area.x + area.width && bounds.y + bounds.height <= area.y + area.height, "all of it is on the screen");
  await place(left);
  await choose("Large");
  await waitFor("the window to take it again", async () => (await look()).bounds.width === large.width);
  ok(`Large in Settings: ${large.width} × ${large.height} at once, and again after the window was dragged smaller`);

  await quit();
  const file = join(dataDir, "desktop", "window.json"), kept = JSON.parse(readFileSync(file, "utf8")) as { left?: unknown };
  assert.ok(kept.left, "the app keeps the window's place in its own folder");
  delete kept.left;
  writeFileSync(file, JSON.stringify(kept));
  page = await open();
  await still();
  assert.deepEqual((await look()).bounds, resized(first.primary, "large", first.primary));
  ok("with nothing remembered: the default chosen in Settings");

  await place(left);
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  const zoomed = await waitFor("the window to be zoomed", async () => { const now = await look(); return now.zoomed ? now : null; });
  await quit();
  page = await open();
  await waitFor("the window to be zoomed again", async () => JSON.stringify((await look()).bounds) === JSON.stringify(zoomed.bounds));
  await choose("Small");
  await waitFor("a zoomed window to take the small size", async () => (await look()).bounds.width === fitted(WINDOW_SIZES.small, first.primary).width);
  ok("zoomed: opened zoomed again, and made small from there");

  await place(left);
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true));
  await waitFor("full screen", async () => (await look()).full);
  await quit();
  page = await open();
  await waitFor("full screen again", async () => (await look()).full);
  await waitFor("the page to know it", () => page.evaluate("document.documentElement.classList.contains('full-screen')"));
  await choose("Large");
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false));
  await waitFor("the window out of full screen at the size chosen there", async () => { const now = await look(); return !now.full && now.bounds.width === large.width; });
  ok("full screen: opened in full screen again; a size chosen there is taken on leaving it");
  console.log("\nAll checks passed.");
} finally {
  await quit().catch(() => {});
  const gone = new Promise((resolve) => node.once("exit", resolve));
  if (node.exitCode === null) { node.kill(); await gone; }
  rmSync(dataDir, { recursive: true, force: true });
}
