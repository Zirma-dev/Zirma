/** What the model thought, as one line that opens (docs/design/thinking.md §4): "Thought for 12 seconds", and under it the
 * thought's words. A development session has one line a thought, among its steps, for each that took
 * a second or more (turnFacts.ts `THOUGHT_LINE_MS`); a chat has one a turn, over the reply, for all the turn's thoughts. While a thought is being written the line says "Thinking" and its words come as
 * they are written; once it is recorded the same line says how long it took, and stays open if it was.
 *
 * The words are the model's draft, not Zirma's reply: plain text as it came (no Markdown, no links, since a thought
 * may copy out a page or a mail it read), lighter and smaller than the reply, with no button to copy, say or keep
 * them. A thought with no words still has its line, which does not open. */
import { intlLocale, t } from "../i18n/index.ts";
import { Icon } from "../shell/icons.tsx";
import { Fold } from "./Fold.tsx";
import { THOUGHT_DAYS, thoughtFor, type Thought } from "./turnFacts.ts";

/** The thought being written: its number (the one its record will have), its words so far, and how long the turn has
 * worked when this line stands in for the turn's working line. */
export interface Writing { id: number; text: string; elapsed?: string }

const DAY_MS = 86_400_000;

/** `thoughts`: the recorded ones this line stands for, in order. `writing`: the one after them, not recorded yet. */
export function ThoughtLine({ thoughts, writing }: { thoughts: Thought[]; writing?: Writing }) {
  const worded = thoughts.filter((thought) => thought.text);
  const label = !writing ? <span>{thoughtFor(thoughts.reduce((sum, thought) => sum + thought.ms, 0))}</span>
    // Standing in for the working line, it reads as that line does; otherwise the model has gone on to its next
    // thing and this thought's record is on its way.
    : writing.elapsed === undefined ? <span>{t("run.thinking")}</span>
    : <><span className="working-label">{t("run.thinking")}</span><span className="elapsed">{writing.elapsed}</span></>;
  if (!writing && !worded.length) {
    // Nothing to open: the model gave no words, or they were kept their days and dropped.
    const old = thoughts.every((thought) => Date.now() - Date.parse(thought.at) > THOUGHT_DAYS * DAY_MS);
    return <p className="thought" title={old ? t("run.thoughtGone", { days: THOUGHT_DAYS }) : t("run.thoughtNone")}>{label}</p>;
  }
  return (
    <Fold className="thought" head={<>{label}<Icon name="down" /></>}>
      {worded.map((thought) => (
        <p className="thought-words" key={thought.id}>
          {thought.cut ? <span className="thought-cut">{t("run.thoughtCut", { n: thought.cut.toLocaleString(intlLocale()) })}</span> : null}
          {thought.text}
        </p>
      ))}
      {writing && <p className="thought-words" key={writing.id}>{writing.text}</p>}
    </Fold>
  );
}
