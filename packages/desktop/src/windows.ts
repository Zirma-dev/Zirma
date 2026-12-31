/** The Mac app's window: the main window with its browser panes; showing and hiding it, and answering the home node's requests only this app can answer (what is in a browser pane). */
import { app, BrowserWindow, dialog, nativeTheme, screen } from "electron";
import { itemUrl, pageUrl } from "@zirma/words/notice";
import { Browser } from "./browser.ts";
import { askBeforeLeaving } from "./stay.ts";
import { installTextMenu } from "./text-menu.ts";
import { client, logged, openExternal, preload, sameOrigin, say, screenLocked, state } from "./state.ts";
import { fitted, keepWindow, keptWindow, placed, resized, WINDOW_SIZES, type WindowSize } from "./window-size.ts";

const webPreferences = () => ({
  preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
  additionalArguments: [`--alfred-device=${encodeURIComponent(`${state.device}.window`)}`],
});

/** Tells the main window's page whether the user is looking at it. The page cannot reliably tell it was hidden, and
 * a window in front on a locked screen is not looked at either. `locked`: what a lock or an unlock has just said;
 * otherwise the system is asked. */
export function sayAttention(window: BrowserWindow | null = state.main, locked: boolean = screenLocked()): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send("attention", !locked && window.isVisible() && window.isFocused());
}

/** Chromium's code for a page left before it had loaded: another one is on its way, so nothing was missed. */
const ABORTED = -3;
/** Whether the main window's page could not be loaded, and nothing was loaded since. */
let missedPage = false;

/** Where the app keeps its own files, the window's place among them. */
const ownFiles = () => app.getPath("userData");
const KEEP_MS = 300;

/** Keeps how the window is left (window-size.ts): a moment after it was last moved or resized, and as it closes. In
 * full screen, what is kept is the place it goes back to. */
function keepPlace(window: BrowserWindow): void {
  let soon: NodeJS.Timeout | undefined;
  const keep = () => {
    clearTimeout(soon);
    if (window.isDestroyed()) return;
    const full = window.isFullScreen();
    try {
      keepWindow(ownFiles(), { left: full ? window.getNormalBounds() : window.getBounds(), full });
    } catch (error) {
      console.warn("[zirma] keeping the window's place failed:", error instanceof Error ? error.message : error);
    }
  };
  for (const change of ["move", "resize", "enter-full-screen", "leave-full-screen"] as const) {
    window.on(change as "move", () => { clearTimeout(soon); soon = setTimeout(keep, KEEP_MS); });
  }
  window.on("close", keep);
}

/** Brings the window to the front, where it stands and as large as it is. With Stage Manager on, macOS moves a window
 * off the strip of the other ones as it comes on the screen, and narrows one too wide for that; left so, each opening
 * would change its place. */
function bringUp(window: BrowserWindow): void {
  const at = window.isVisible() || window.isFullScreen() ? null : window.getBounds();
  window.show();
  if (at) window.setBounds(at);
  window.focus();
}

function createMain(path = "/"): BrowserWindow {
  const { size, left, full } = keptWindow(ownFiles()), { workArea } = screen.getPrimaryDisplay();
  const window = new BrowserWindow({
    ...(left ? placed(left, screen.getDisplayMatching(left).workArea) : resized(workArea, size, workArea)),
    minWidth: 720, minHeight: 480, show: false, title: "Zirma",
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 19 }, // centred in the 52 px top bar (styles.css --top-h)
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#171613" : "#fcf9f6", // the paper theme's page colour (tokens.css)
    webPreferences: webPreferences(),
  });
  installTextMenu(window, window.webContents);
  keepPlace(window);
  if (full) window.once("show", () => setImmediate(() => { if (!window.isDestroyed()) window.setFullScreen(true); }));
  window.on("close", (event) => {
    // Closing the window hides it; Zirma keeps running.
    if (!state.quitting) { event.preventDefault(); window.hide(); }
  });
  // Notes with an edit not saved yet asks to stay: the user is asked over the window, never left with a quit that
  // silently does nothing.
  askBeforeLeaving(window.webContents, {
    quitting: () => state.quitting,
    ask: (quitting) => {
      bringUp(window);
      const choice = dialog.showMessageBoxSync(window, {
        type: "warning",
        message: say(quitting ? "mac.unsaved.quitTitle" : "mac.unsaved.leaveTitle"),
        detail: say(quitting ? "mac.unsaved.quitDetail" : "mac.unsaved.leaveDetail"),
        buttons: [say(quitting ? "mac.unsaved.quit" : "mac.unsaved.leave"), say("mac.unsaved.stay")],
        defaultId: 1, cancelId: 1,
      });
      return choice === 0;
    },
    stayed: () => {
      // Back to running: closing the window hides it again, and the home node's requests are served again.
      state.quitting = false;
      void serveDesk();
    },
  });
  const attention = () => sayAttention(window);
  for (const change of ["focus", "blur", "show", "hide", "minimize", "restore"] as const) window.on(change as "focus", attention);
  window.webContents.on("did-finish-load", attention);
  // Full screen hides the window buttons: the page drops the room it keeps for them.
  const fullScreen = () => { if (!window.isDestroyed()) window.webContents.send("full-screen", window.isFullScreen()); };
  for (const change of ["enter-full-screen", "leave-full-screen"] as const) window.on(change as "enter-full-screen", fullScreen);
  window.webContents.on("did-finish-load", fullScreen);
  window.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: "deny" }; });
  window.webContents.on("will-navigate", (event, url) => { if (!sameOrigin(url)) { event.preventDefault(); openExternal(url); } });
  // A part of the window that fails to draw says so in one `[zirma]` error line (ui shell/Crash.tsx). It goes into
  // this app's log as well, so the stack can still be read once the window was loaded again.
  window.webContents.on("console-message", (event) => {
    if (event.level === "error" && event.message.startsWith("[zirma]")) console.error(`[zirma] window: ${event.message.slice("[zirma]".length).trim().slice(0, 8000)}`);
  });
  // Opened while the home node was not there, the window is empty: remembered, for loadMissedPage.
  window.webContents.on("did-start-navigation", (_event, _url, inPage, mainFrame) => { if (mainFrame && !inPage) missedPage = false; });
  window.webContents.on("did-fail-load", (_event, code, _why, _url, mainFrame) => { if (mainFrame && code !== ABORTED) missedPage = true; });
  const tell = (channel: string, what: unknown) => { if (!window.isDestroyed()) window.webContents.send(channel, what); };
  const browser = state.browser = new Browser(window, { own: client.base, onState: (pane) => tell("browser-state", pane), onPress: (id) => tell("browser-press", id) });
  // A page that reloads (or leaves the session) no longer holds a place for its panes.
  window.webContents.on("did-start-navigation", (_event, _url, inPage, mainFrame) => { if (mainFrame && !inPage) browser.panes.hideAll(); });
  void window.loadURL(`${client.base}${path}`);
  return window;
}

/** The home node answers again: a window whose page could not be loaded without it loads that page now. */
export function loadMissedPage(): void {
  if (missedPage && state.main && !state.main.isDestroyed()) state.main.webContents.reload();
}

export function showMain(options: { runId?: string; item?: string | null; page?: { page: string; item?: string }; composer?: boolean } = {}): void {
  const path = options.page ? pageUrl(options.page.page, options.page.item) : options.item !== undefined ? itemUrl(options.item) : null;
  if (!state.main || state.main.isDestroyed()) state.main = createMain(path ?? "/");
  else if (path && state.main.webContents.getURL() !== client.base + path) void state.main.loadURL(client.base + path);
  const window = state.main;
  const reveal = () => {
    bringUp(window);
    if (options.runId) window.webContents.send("focus-run", options.runId);
    if (options.composer) window.webContents.send("focus-composer");
  };
  if (window.webContents.isLoading()) window.webContents.once("did-finish-load", reveal);
  else reveal();
}

/** The default window size, as Settings shows it: which one it is, and what it comes to on the window's screen. */
export function windowSize(): { size: WindowSize; width: number; height: number } {
  const { size } = keptWindow(ownFiles());
  const display = state.main && !state.main.isDestroyed() ? screen.getDisplayMatching(state.main.getBounds()) : screen.getPrimaryDisplay();
  return { size, ...fitted(WINDOW_SIZES[size], display.workArea) };
}

/** Another default window size: kept, and the window takes it at once (one in full screen, when it leaves that). */
export function setWindowSize(size: WindowSize): void {
  keepWindow(ownFiles(), { size });
  const window = state.main;
  if (!window || window.isDestroyed()) return;
  const take = () => {
    const now = window.getBounds();
    window.setBounds(resized(now, keptWindow(ownFiles()).size, screen.getDisplayMatching(now).workArea));
  };
  if (window.isFullScreen()) window.once("leave-full-screen", take);
  else take();
}

export function toggleMain(): void {
  if (state.main?.isVisible() && state.main.isFocused()) state.main.hide();
  else showMain({ composer: true });
}

/** The home node asks for what only this app can do (today: what is in a browser pane). The app comes for those
 * requests, one at a time, for as long as it runs. It stops once the app is quitting; started again after a quit was
 * called off, it carries on, and while it still runs a second start is the same one. */
let serving: Promise<void> | null = null;
export function serveDesk(): Promise<void> {
  serving ??= comeForRequests().finally(() => { serving = null; });
  return serving;
}

async function comeForRequests(): Promise<void> {
  for (;;) {
    if (state.quitting) return;
    try {
      const response = await fetch(`${client.base}/api/desktop/requests`, { signal: AbortSignal.timeout(40_000) });
      if (!response.ok) throw new Error(`requests: ${response.status}`);
      const { request } = await response.json() as { request: { id: string; type: string; params?: { pane?: unknown } } | null };
      if (!request) continue;
      let outcome: { ok: true; result: unknown } | { ok: false; error: string };
      try {
        // Which pane is meant; an older home node names none.
        const pane = typeof request.params?.pane === "string" ? request.params.pane : undefined;
        const panes = state.browser?.panes;
        if (request.type === "browser.where") outcome = { ok: true, result: panes?.where(pane) ?? { open: false } };
        else if (request.type === "browser.read") outcome = { ok: true, result: await panes?.read(pane) ?? { open: false } };
        else outcome = { ok: false, error: `This app cannot do ${request.type}` };
      } catch (error) {
        outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      await logged(fetch(`${client.base}/api/desktop/requests/${request.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(outcome), signal: AbortSignal.timeout(10_000) }), "answering a request");
    } catch {
      // The home node is away or older than this: try again in a while.
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}
