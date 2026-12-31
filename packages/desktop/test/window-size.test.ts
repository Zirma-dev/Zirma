/** The size and place the main window opens at, and the size Settings gives it (src/window-size.ts): as it was left, never
 * larger than the screen has room for nor out of reach, and kept on this Mac. That the window itself does so is in window-size.e2e.ts. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fitted, isWindowSize, keepWindow, keptWindow, placed, resized, WINDOW_SIZES } from "../src/window-size.ts";

/** Without the menu bar and the Dock: a large screen, one to its right, and a small laptop's. */
const LARGE = { x: 58, y: 30, width: 1862, height: 1050 }, RIGHT = { x: 1920, y: 30, width: 1920, height: 1050 }, LAPTOP = { x: 0, y: 34, width: 1470, height: 840 };

test("a size is as it is named where there is room, and as much of it as fits where there is not", () => {
  assert.deepEqual(fitted(WINDOW_SIZES.standard, LARGE), { width: 1460, height: 920 });
  assert.deepEqual(fitted(WINDOW_SIZES.standard, LAPTOP), { width: 1460, height: 840 });
  assert.deepEqual(fitted(WINDOW_SIZES.large, LAPTOP), { width: 1470, height: 840 });
});

test("a window takes a size around its own middle, and stays on its screen", () => {
  assert.deepEqual(resized({ x: 400, y: 160, width: 1120, height: 760 }, "standard", LARGE), { x: 230, y: 80, width: 1460, height: 920 });
  assert.deepEqual(resized({ x: 58, y: 30, width: 720, height: 480 }, "standard", LARGE), { x: 58, y: 30, width: 1460, height: 920 }, "in a corner: it grows away from it");
  assert.deepEqual(resized({ x: 3100, y: 600, width: 720, height: 480 }, "small", RIGHT), { x: 2720, y: 320, width: 1120, height: 760 }, "on the screen to the right: it stays there");
  assert.deepEqual(resized({ x: 100, y: 100, width: 800, height: 600 }, "large", LAPTOP), LAPTOP, "more than there is room for: the whole screen");
});

test("a window opens where it was left; one that could not be reached there, or is too large now, on the screen", () => {
  for (const left of [{ x: 190, y: 66, width: 1564, height: 948 }, { x: 1700, y: 900, width: 1460, height: 920 }, { x: -1200, y: 30, width: 1460, height: 920 }]) assert.deepEqual(placed(left, LARGE), left);
  assert.deepEqual(placed({ x: 4000, y: 100, width: 1500, height: 900 }, RIGHT), { x: 2340, y: 100, width: 1500, height: 900 }, "its screen is gone");
  assert.deepEqual(placed({ x: 300, y: -900, width: 1460, height: 920 }, LARGE), { x: 300, y: 30, width: 1460, height: 920 }, "its screen was above");
  assert.deepEqual(placed({ x: 190, y: 66, width: 1564, height: 948 }, LAPTOP), LAPTOP, "the screen is smaller");
});

test("what is kept is there again, each part by itself; what cannot be read is as on a new Mac", (t) => {
  const parent = mkdtempSync(join(tmpdir(), "zirma-window-size-test-")), folder = join(parent, "Desktop");
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const fresh = { size: "standard", left: null, full: false }, left = { x: 190, y: 66, width: 1564, height: 948 };
  assert.deepEqual(keptWindow(folder), fresh);
  keepWindow(folder, { size: "large" });
  keepWindow(folder, { left, full: true });
  assert.deepEqual(keptWindow(folder), { size: "large", left, full: true });
  keepWindow(folder, { size: "small" });
  assert.deepEqual(keptWindow(folder), { size: "small", left, full: true });
  for (const text of ["", "null", "7", '{"size":"huge","left":{"x":1,"y":2},"full":"yes"}', '{"left":{"x":0,"y":0,"width":0,"height":900}}']) {
    writeFileSync(join(folder, "window.json"), text);
    assert.deepEqual(keptWindow(folder), fresh, text);
  }
  assert.equal(isWindowSize("toString"), false);
});
