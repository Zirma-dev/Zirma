/** Zirma's icons as pixels: the resting tesseract, its far edges paler (as everywhere else). The app icon has it on a
 * paper rounded square drawn to the macOS icon grid (the square fills 824 of 1024, corners as a superellipse, so
 * macOS does not put it in a grey frame); the menu-bar icon is the figure alone, in transparency only.
 * No Electron here, so they can be rendered and checked in plain Node.
 */
import { markSegments, PALETTES } from "@zirma/ui/figure";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: number[], b: number[], u: number) => a.map((x, i) => x + (b[i] - x) * u);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** The figure's lines, back to front, `unit` pixels to one of the mark's 120 and its middle (60,60) at `centre`. */
function figureLines(unit: number, centre: number) {
  const at = (v: number) => centre + (v - 60) * unit;
  return markSegments().sort((a, b) => a[2] - b[2]).map(([a, b, near]) => ({ ax: at(a[0]), ay: at(a[1]), bx: at(b[0]), by: at(b[1]), near }));
}

/** How much of the pixel around (px, py) a line covers, 0 to 1. */
function coverage(line: ReturnType<typeof figureLines>[number], halfWidth: number, px: number, py: number): number {
  const dx = line.bx - line.ax, dy = line.by - line.ay;
  const t = clamp(((px - line.ax) * dx + (py - line.ay) * dy) / (dx * dx + dy * dy || 1));
  return clamp(halfWidth + 0.5 - Math.hypot(px - (line.ax + t * dx), py - (line.ay + t * dy)));
}

/** RGBA, `size` × `size`, unpremultiplied. */
export function appIconPixels(size = 512): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const paper = rgb("#fffdfc"), ink = rgb(PALETTES.light.ind);
  const half = (size * 824) / 1024 / 2, centre = size / 2;
  const n = 5; // superellipse exponent: close to Apple's continuous corners

  // The tesseract (92 of the mark's 120 units tall, centred on 60,60) fills 78% of the square's height.
  const unit = (half * 2 * 0.78) / 92;
  // Lines as thick as the home-screen icon's (FAVICON in packages/ui/scripts/favicon.ts), so both read the same.
  const halfWidth = (8.5 * unit) / 2;
  const lines = figureLines(unit, centre).map((line) => ({ ...line, colour: mix(ink, paper, (1 - line.near) * 0.62) }));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5, py = y + 0.5;
      const u = Math.abs(px - centre) / half, v = Math.abs(py - centre) / half;
      const edge = clamp((1 - Math.pow(Math.pow(u, n) + Math.pow(v, n), 1 / n)) * half + 0.5);
      if (edge <= 0) continue;
      let colour = paper;
      for (const line of lines) {
        const cover = coverage(line, halfWidth, px, py);
        if (cover > 0) colour = mix(colour, line.colour, cover);
      }
      const i = (y * size + x) * 4;
      out[i] = colour[0]; out[i + 1] = colour[1]; out[i + 2] = colour[2]; out[i + 3] = Math.round(255 * edge);
    }
  }
  return out;
}

/** The menu-bar icon, `size` × `size`: black, so only the alpha counts (macOS tints a template image). A line is the more
 * see-through the farther it is, and where two cross the nearer one counts, not the sum of both. */
export function menuIconPixels(size = 36): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const weight = 7; // a little over the logo's 6, as at any size this small
  const unit = (size * 0.97) / (92 + weight), halfWidth = (weight * unit) / 2;
  const lines = figureLines(unit, size / 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alpha = 0;
      for (const line of lines) alpha += (1 - (1 - line.near) * 0.68 - alpha) * coverage(line, halfWidth, x + 0.5, y + 0.5);
      out[(y * size + x) * 4 + 3] = Math.round(255 * alpha);
    }
  }
  return out;
}
