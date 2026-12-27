/** ⌘ on a Mac or an iPhone/iPad, Ctrl+ elsewhere. */
export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

/** An iPhone or an iPad, whichever browser: an iPad's says it is a Mac, but a Mac has no touch screen. */
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Opened from the home screen, as an app of its own. */
export const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
