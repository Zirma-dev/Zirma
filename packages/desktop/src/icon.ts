/** The menu bar icon: Zirma's figure, its far lines more see-through (icon-art.ts). Drawn at 2x as a template image so
 * macOS tints it for light and dark menu bars.
 */
import { nativeImage, type NativeImage } from "electron";
import { appIconPixels, menuIconPixels } from "./icon-art.ts";

export function trayIcon(): NativeImage {
  const size = 36; // 18 pt at 2x, the usual menu-bar icon size
  const image = nativeImage.createFromBitmap(Buffer.from(menuIconPixels(size)), { width: size, height: size, scaleFactor: 2 });
  image.setTemplateImage(true);
  return image;
}

/** The Dock icon: the tesseract on a paper rounded square (icon-art.ts). Set at launch; a packaged
 * Zirma.app would carry the same picture in its bundle, so it shows before launch too. */
export function appIcon(size = 512): NativeImage {
  const rgba = appIconPixels(size);
  const bgra = Buffer.alloc(rgba.length);
  // BGRA with premultiplied alpha, as Skia stores it; only the anti-aliased rim has alpha below 255.
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] / 255;
    bgra[i] = Math.round(rgba[i + 2] * alpha); bgra[i + 1] = Math.round(rgba[i + 1] * alpha); bgra[i + 2] = Math.round(rgba[i] * alpha); bgra[i + 3] = rgba[i + 3];
  }
  return nativeImage.createFromBitmap(bgra, { width: size, height: size });
}
