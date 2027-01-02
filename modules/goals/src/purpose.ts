/** What a goal is for, said in its main thread (docs/design/desk.md §17.3 1), as one line at the top of its overview.
 *
 * Words of the user's that fit on a line stand there as they wrote them: Zirma says which of their words, and they are
 * copied from the message itself. Longer ones become a short line Zirma writes, and are kept in full with it, for the
 * overview to show and to take the line back. The first line is written at once, and its turn's event keeps what stood
 * there. Any line after that, because the goal is another now or the one there is too long, waits under its turn for the
 * user's yes (`setLine` is the step). */
import { leftOut, proposalsOf, proposeChange, recordDomainEvent, refusedSteps, saidHere, withdrawProposals, type SaidHere, type World } from "@zirma/module-kit";
import type { NotesPages } from "@zirma/module-notes";
import { goalDetail, hashOf, LINE_OP, updateGoal, type Lang } from "./domain.ts";
import { fileTold } from "./told.ts";
import { WORDS_MAX, type GoalDetail, type GoalLine, type GoalSummary } from "./types.ts";

export const WORDED = "goal.worded";
const KEY = "goal-line:";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** What fits on one line of the overview at its size: 28 Chinese characters, or twice as many letters. */
const LINE_WIDTH = 56;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u;
export const fitsLine = (text: string): boolean => [...text].reduce((width, letter) => width + (WIDE.test(letter) ? 2 : 1), 0) <= LINE_WIDTH;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** As a line at the top of a page: without a full stop. */
const asLine = (text: string) => oneLine(text).replace(/[。.]+$/u, "");
/** What is compared of a text: letters and figures, one width, one case. A model copies words with another comma or a
 * space gone. */
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The part of what the user wrote that these words are, as they wrote it, from the latest message that has it; null when
 * none does. Marks the user put right after it, other than a comma, are part of it. */
export function exactWords(said: Pick<SaidHere, "words"> | null, quote: string): string | null {
  const wanted = plain(quote);
  if (!said || !wanted) return null;
  for (const { text: message } of said.words.toReversed()) {
    // Each letter of the message as compared, with where it stands in it.
    let text = "";
    const at: Array<{ from: number; to: number }> = [];
    let index = 0;
    for (const letter of message) {
      const one = plain(letter);
      for (const _ of one) at.push({ from: index, to: index + letter.length });
      text += one;
      index += letter.length;
    }
    const start = text.indexOf(wanted);
    if (start === -1 || (wanted.length < 2 && text !== wanted)) continue;
    const from = at[[...text.slice(0, start)].length].from, to = at[[...text.slice(0, start + wanted.length)].length - 1].to;
    return message.slice(from, to) + (/^[)）」』”’"'》】!！?？。.]+/u.exec(message.slice(to))?.[0] ?? "");
  }
  return null;
}

/** Whether the line on a goal's overview is too long for one, and Zirma has not offered another in its place, here or in
 * a main thread before this one where the user said no: it offers a short one, once. */
export const wantsShorter = (world: World, goal: string, sentence: string, thread: string): boolean => !fitsLine(sentence)
  && !refusedSteps(world, keyOf(goal, sentence)).length
  && !proposalsOf(world, thread).some(({ steps: [step] }) => step?.op === LINE_OP && (step.input as { was: GoalLine }).was.sentence === sentence);
const keyOf = (goal: string, now: string) => `${KEY}${goal}:${hashOf(now)}:`;

/** Keeps what the goal is for: at the top of its overview at once while nothing is there, else as a line that waits for
 * the user's yes. Answers what the model reads back. */
export function keepPurpose(world: World, notes: NotesPages, lang: Lang, { id }: GoalSummary, input: { words: string; line?: string }): string {
  const goal = goalDetail(world, notes.library(world).library, id), was: GoalLine = { sentence: goal.sentence, words: goal.words };
  const said = saidHere(world);
  if (!said?.asked) return "Not kept: only what the user says here is.";
  if (was.sentence && !fileTold(world, goal)) return ["Not kept: there is a line already.", ...leftOut(1, "line")].join(" ");
  // What stands there already is the user's too: a shorter line can be made of it.
  const words = [exactWords(said, input.words), was.words, was.sentence].find((one) => one && plain(one).includes(plain(input.words)));
  if (!words || !plain(input.words)) return "Not kept: these are not the user's own words. Copy the part of their message that says what this is for, exactly as they wrote it.";
  const own = asLine(words), short = asLine(input.line ?? "");
  if (!fitsLine(own) && !short) return "Not kept: their words are too long for one line. Give `line` as well: what they want to reach, in one short line, in their terms and their language.";
  if (!fitsLine(own) && !fitsLine(short)) return "Not kept: `line` is too long. At most 28 Chinese characters, or 56 letters: only what they want to reach.";
  const next: GoalLine = fitsLine(own) ? { sentence: own, words: "" } : { sentence: short, words: oneLine(words).slice(0, WORDS_MAX) };
  if (next.sentence === was.sentence) return "It says this already.";
  if (was.sentence) return offerLine(world, lang, goal, next, was);
  setLine(world, notes, { id, library: goal.library, ...next, was });
  return `Kept at the top of its overview: “${next.sentence}”${next.words ? ", with their own words under it" : ", in their words"}. The user sees that; not a word about it.`;
}

const TITLE: Record<Lang, string> = { zh: "总览最上面换一句", en: "Another line for the overview" };

/** Another line for the overview, waiting under the turn: in the place of one still waiting, and never one the user said
 * no to while the same line stands there. */
function offerLine(world: World, lang: Lang, goal: GoalDetail, next: GoalLine, was: GoalLine): string {
  const key = `${keyOf(goal.id, was.sentence)}${hashOf(next.sentence)}`;
  withdrawProposals(world, `${KEY}${goal.id}:`, [LINE_OP]);
  const made = proposeChange(world, {
    title: TITLE[lang], summary: "",
    steps: [{ op: LINE_OP, input: { id: goal.id, library: goal.library, ...next, was }, preview: next.sentence }],
    key, ttlMs: TTL_MS, quiet: true,
  });
  if (made.ok) return `Shown under your reply, for the user to put in place of “${was.sentence}” or not. Nothing has changed, and only their press changes it. Answer what they said; not a word about this line.`;
  return made.why === "declined" ? "The user already said no to this line; leave it as it is." : "Not proposed.";
}

/** Writes the line, and the words it was made of, as long as what stood there still does. */
export function setLine(world: World, notes: NotesPages, { id, library, sentence, words, was }: GoalLine & { id: string; library?: string; was: GoalLine }): { ok: true } {
  updateGoal(world, notes, id, { sentence, words }, was, library);
  const { page } = goalDetail(world, notes.library(world).library, id);
  world.tx(() => recordDomainEvent(world, { kind: WORDED, subject: `goal:${id}`, payload: { goal: id, sentence, words, was, page } }));
  return { ok: true };
}
