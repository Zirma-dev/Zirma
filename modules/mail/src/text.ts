/** A message's body as the text Zirma keeps: what a person would read in the mail, nothing a mail program hides.
 * HTML is parsed (linkedom), not cut apart with patterns, so every character reference is decoded and tables, lists
 * and hidden parts are known for what they are. A link keeps its address as `[words](address)`: the model can follow
 * it, and the Mail page draws the words as the link (`wordedLinkParts` in @zirma/words/links).
 *
 * Anyone who has the address can send any HTML, and it is read on the home node's one thread. So the reading is
 * bounded (how many tags, how deep, how much text), and no pattern here tries a run of characters again from each of
 * them: those are taken off from the end, one by one (`withoutTail`). */
import { parseHTML } from "linkedom";

/** The most of a body that is kept. */
export const BODY_MAX = 20_000;
/** Text read before the rest is left alone: well over what is kept, as tidying makes it shorter. */
const MOST_TEXT = 3 * BODY_MAX;
/** Tags given to the parser: as many as the characters kept. A parser given 100,000 nested ones takes seconds. */
const MOST_TAGS = 20_000;
/** How deep parts stand in one another and are still read. A long thread quotes itself a few deeper with each answer;
 * each level is a call of `walk`, and the stack holds about two thousand. */
const DEEPEST = 500;

/** Characters that take no room: mail programs pad a preview line with them, and they stop words from matching. */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: a list of single invisible characters, combining ones among them on purpose
const INVISIBLE = /[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁤⁪-⁯ㅤ﻿ﾠ]/g;
const WIDE_SPACE = /[   ]/g;
/** Styles that keep an element off the screen: the preview line written for the inbox list, or a phone-only copy. */
const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|max-height\s*:\s*0(?:px)?\s*(?:!important\s*)?(?:;|$))/i;
const SKIPPED = new Set(["head", "style", "script", "title", "meta", "link", "template", "noscript", "img", "svg", "picture", "video", "audio", "map", "object", "iframe"]);
/** Elements that stand on lines of their own. */
const LINE = new Set(["div", "tr", "li", "dt", "dd", "section", "article", "header", "footer", "main", "nav", "aside", "address", "center", "figure", "figcaption", "form", "fieldset", "caption", "tbody", "thead", "tfoot"]);
/** Elements set apart by an empty line. */
const PARAGRAPH = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "dl", "table", "pre", "hr"]);

interface Out {
  text: string;
  /** Something of the mail was not read: too deep, or after the most that is read. */
  cut: boolean;
}
/** The little of a parsed node the walk reads; modules are compiled without the DOM's types. */
interface MailNode {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  childNodes: ArrayLike<MailNode>;
  tagName?: string;
  hasAttribute?(name: string): boolean;
  getAttribute?(name: string): string | null;
}
/** `text` without the characters of `tail` at its end. */
function withoutTail(text: string, tail: string): string {
  let end = text.length;
  while (end > 0 && tail.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}
/** Whether the line being written has a word on it yet. */
function lineBegun(out: Out): boolean {
  for (let at = out.text.length - 1; at >= 0 && out.text[at] !== "\n"; at--) if (out.text[at].trim()) return true;
  return false;
}
/** Ends the line being written; `blank` leaves an empty line after it. Nothing is added at the very start. */
function endLine(out: Out, blank = false) {
  out.text = withoutTail(out.text, " \t");
  if (!out.text) return;
  const want = blank ? "\n\n" : "\n";
  if (!out.text.endsWith(want)) out.text = withoutTail(out.text, "\n") + want;
}

const bare = (address: string) => address.replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();

/** The parts of `node`, one after another, until enough is read. Those of a numbered list are told their number. */
function walkParts(node: MailNode, out: Out, pre: boolean, depth: number) {
  const numbered = node.tagName?.toLowerCase() === "ol";
  let number = 0;
  for (const child of Array.from(node.childNodes)) {
    if (out.text.length > MOST_TEXT) { out.cut = true; return; }
    walk(child, out, pre, depth + 1, numbered && child.tagName?.toLowerCase() === "li" ? ++number : 0);
  }
}

function walk(node: MailNode, out: Out, pre: boolean, depth: number, number = 0) {
  if (depth > DEEPEST) { out.cut = true; return; }
  if (node.nodeType === 3) {
    const value = (node.nodeValue ?? "").replace(INVISIBLE, "");
    if (pre) { out.text += value; return; }
    const words = value.replace(/[ \t\r\n\f]+/g, " ");
    const last = out.text.at(-1);
    out.text += last === undefined || last === " " || last === "\n" ? words.replace(/^ /, "") : words;
    return;
  }
  if (node.nodeType !== 1 && node.nodeType !== 11 && node.nodeType !== 9) return;
  const tag = node.tagName?.toLowerCase() ?? "";
  if (SKIPPED.has(tag) || node.hasAttribute?.("hidden") || HIDDEN_STYLE.test(node.getAttribute?.("style") ?? "")) return;
  if (tag === "br") { out.text = `${withoutTail(out.text, " \t")}\n`; return; }
  const children = () => walkParts(node, out, pre || tag === "pre", depth);
  if (tag === "td" || tag === "th") {
    // A row's cells read across, kept apart; an empty cell (a spacer) adds nothing.
    if (!(node.textContent ?? "").replace(INVISIBLE, "").trim()) return;
    if (lineBegun(out)) out.text = `${withoutTail(out.text, " \t")} · `;
    children();
    return;
  }
  if (tag === "li") {
    endLine(out);
    out.text += number ? `${number}. ` : "• ";
    children();
    endLine(out);
    return;
  }
  if (tag === "a") {
    const href = (node.getAttribute?.("href") ?? "").trim();
    const start = out.text.length;
    children();
    const words = out.text.slice(start).trim();
    if (!words || !/^https?:\/\//i.test(href) || /\s/.test(href) || words.includes("\n")) return;
    // A link that shows its own address is left as the address.
    if (bare(words) === bare(href)) return;
    const linked = `[${words.replace(/\[/g, "(").replace(/\]/g, ")")}](${href})`;
    out.text = out.text.slice(0, start) + out.text.slice(start).replace(words, () => linked);
    return;
  }
  if (tag === "blockquote") {
    // Quoted mail keeps its `>` marks, as in a plain mail, so its words are not taken for the sender's own.
    endLine(out, true);
    const inner: Out = { text: "", cut: false };
    walkParts(node, inner, pre, depth);
    out.cut ||= inner.cut;
    const quoted = tidyText(inner.text);
    if (quoted) out.text += quoted.split("\n").map((each) => (each ? (each.startsWith(">") ? `>${each}` : `> ${each}`) : ">")).join("\n");
    endLine(out, true);
    return;
  }
  const paragraph = PARAGRAPH.has(tag), line = LINE.has(tag);
  if (paragraph || line) endLine(out, paragraph);
  children();
  if (paragraph || line) endLine(out, paragraph);
}

/** Text the way it reads: no characters that take no room, no spaces at a line's ends, at most one empty line. */
export function tidyText(text: string): string {
  return text.replace(INVISIBLE, "").replace(WIDE_SPACE, " ").replace(/\r\n?/g, "\n")
    .split("\n").map((line) => withoutTail(line, " \t")).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** A `format=flowed` plain body (RFC 3676) with its lines joined back into paragraphs: a line ending in a space goes
 * on in the next one at the same quote depth; `delsp` drops that space. Quoted lines keep their `>`; the `-- ` over
 * a signature never flows. Mail programs that wrap at 72 characters say so, and a phone would otherwise show the
 * text broken twice. */
export function flowedText(text: string, delsp = false): string {
  const out: string[] = [];
  let open = false, depth = -1;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const quote = /^>+/.exec(raw)?.[0].length ?? 0;
    let line = raw.slice(quote);
    if (line.startsWith(" ")) line = line.slice(1); // space-stuffing
    const flows = line !== "-- " && line.endsWith(" ");
    if (flows && delsp) line = line.slice(0, -1);
    if (open && quote === depth && out.length) out[out.length - 1] += line;
    else out.push((quote ? `${">".repeat(quote)} ` : "") + line);
    open = flows;
    depth = quote;
  }
  return out.join("\n");
}

/** A line without the separators at its ends, and the spaces around them: a row's empty cells leave those. */
function withoutEmptyCells(line: string): string {
  const edge = /[\s·]/;
  let from = 0, to = line.length;
  while (from < to && edge.test(line[from])) from++;
  while (to > from && edge.test(line[to - 1])) to--;
  const kept = (end: string) => (end.includes("·") ? "" : end);
  return kept(line.slice(0, from)).replace(/^ +/, "") + line.slice(from, to) + kept(line.slice(to));
}

/** As much of the HTML as is read: up to its first MOST_TAGS tags. */
function firstTags(html: string): string {
  let seen = 0;
  for (const tag of html.matchAll(/<[a-z]/gi)) if (++seen > MOST_TAGS) return html.slice(0, tag.index);
  return html;
}

/** The readable text of an HTML body, and whether words that would have been kept may be missing from it. */
export function readHtml(html: string): { text: string; missing: boolean } {
  const read = firstTags(html);
  const { document } = parseHTML(`<!doctype html><html><body>${read}</body></html>`);
  const out: Out = { text: "", cut: read.length < html.length };
  walk(document.body as unknown as MailNode, out, false, 0);
  const text = tidyText(out.text.split("\n").map(withoutEmptyCells).join("\n"));
  return { text, missing: out.cut && text.length < BODY_MAX };
}

/** The readable text of an HTML body. */
export const htmlText = (html: string): string => readHtml(html).text;
