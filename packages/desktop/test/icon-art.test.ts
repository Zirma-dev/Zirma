/** The icons drawn from Zirma's figure, as pixels (src/icon-art.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { markSegments } from "@zirma/ui/figure";
import { menuIconPixels } from "../src/icon-art.ts";

test("the menu-bar icon is alpha only, its near lines solid and its far ones see-through, and nothing is cut off", () => {
  const size = 36, pixels = menuIconPixels(size);
  const alpha = (x: number, y: number) => pixels[(Math.floor(y) * size + Math.floor(x)) * 4 + 3];
  assert.ok(pixels.every((value, i) => i % 4 === 3 || value === 0));

  // The middle of a line: the mark's 120 box, 92 of it tall, fills the icon.
  const at = (v: number) => size / 2 + (v - 60) * ((size * 0.97) / 99);
  const middle = (near: number) => {
    const [a, b] = markSegments().find((line) => line[2] === near)!;
    return alpha(at((a[0] + b[0]) / 2), at((a[1] + b[1]) / 2));
  };
  assert.ok(middle(1) > 240, `nearest: ${middle(1)}`);
  assert.ok(middle(0) > 60 && middle(0) < 160, `farthest: ${middle(0)}`);

  const corners = [alpha(0, 0), alpha(size - 1, 0), alpha(0, size - 1), alpha(size - 1, size - 1)];
  assert.deepEqual(corners, [0, 0, 0, 0]);
  const sides = Array.from({ length: size }, (_, y) => [alpha(0, y), alpha(size - 1, y)]).flat();
  assert.ok(sides.every((value) => value === 0));
});
