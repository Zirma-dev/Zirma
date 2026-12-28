/** The Mac app. It is one device on the home node, with what only a Mac can
 * do: system notifications, a menu bar item, a global hotkey, the Dock's badge,
 * and knowing when the user locks the screen and comes back.
 * The home node runs under launchd, so none of Zirma's work depends on it.
 *
 * This file is the order things start in. The parts (docs/design/ui-folders.md §3): boot.ts (before anything else
 * reads the environment), state.ts (what they share), windows.ts, machine.ts, notices.ts, tray.ts, node.ts, ipc.ts.
 */
import "./boot.ts";
import { app, globalShortcut, Tray } from "electron";
import { watchPresence } from "./machine.ts";
import { appIcon, trayIcon } from "./icon.ts";
import { wireIpc } from "./ipc.ts";
import { nodeConnection, offerToMove, showStartError, startHomeNode } from "./node.ts";
import { refresh } from "./notices.ts";
import { client, deviceId, HOTKEY, state } from "./state.ts";
import { appMenu, updateTray } from "./tray.ts";
import { serveDesk, showMain, toggleMain } from "./windows.ts";

app.on("second-instance", () => showMain({ composer: true }));
app.on("activate", () => showMain());
app.on("window-all-closed", () => { /* Zirma stays in the menu bar */ });
app.on("before-quit", () => { state.quitting = true; });
app.on("will-quit", () => globalShortcut.unregisterAll());

app.whenReady().then(async () => {
  offerToMove();
  state.device = deviceId();
  appMenu();
  wireIpc();
  app.dock?.setIcon(appIcon());
  state.tray = new Tray(trayIcon());
  state.tray.on("click", () => state.tray?.popUpContextMenu());
  updateTray();

  await startHomeNode();
  // Also when it did not start: everything below keeps trying, so a node that comes up late finds the whole app.
  client.follow(() => void refresh(), nodeConnection);

  void serveDesk();
  if (state.mode !== "stopped" && !app.getLoginItemSettings().wasOpenedAtLogin) showMain();
  if (!globalShortcut.register(HOTKEY, toggleMain)) console.warn(`[zirma] could not register ${HOTKEY}`);
  watchPresence();
}).catch((error: unknown) => {
  console.error(error);
  showStartError(error);
});
