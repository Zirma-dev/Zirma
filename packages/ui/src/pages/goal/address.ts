/** What is typed where a web page's address goes (docs/design/desk.md §17.5), as the address to open: an address, which may
 * be said without its scheme, or words, which are searched for on the web. No page's name for a site is guessed at: a word
 * with no dot in it is a word. */

/** Where words are searched for. */
const SEARCH = "https://www.google.com/search?q=";

const LOCAL = /^(?:localhost|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]\S*)?$/i, PORT = /^[a-z0-9.-]+:\d{1,5}(?:[/?#]\S*)?$/i;
const HOST = /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\.?(?:[/?#]\S*)?$/u;

export const searchFor = (words: string): string => SEARCH + encodeURIComponent(words.trim());

export function addressTyped(said: string): string | null {
  const text = said.trim();
  if (!text) return null;
  const written = /^https?:\/\/\S+$/i.test(text) ? text : LOCAL.test(text) || PORT.test(text) ? `http://${text}` : HOST.test(text) ? `https://${text}` : null;
  if (written) try { return new URL(written).href; } catch { /* Not one after all (a port too high): words, then. */ }
  return searchFor(text);
}
