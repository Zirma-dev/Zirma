/** What a conversation with Zirma runs on, in the input its words are typed in (docs/design/talk-views.md §2.1 5): the
 * model by its name, and beside it how hard it thinks and how fast it writes, which open over the input. The panel
 * beside a page and the Chats page have it in their composer, a goal's conversations in the ask bar at their foot. A
 * development session keeps its own row under the composer (SessionBar.tsx `SessionSettings`). */
import { useId, useRef, useState } from "react";
import { ModelPicker } from "../shell/ModelPicker.tsx";
import { usePressAway } from "../shell/useMenu.ts";
import { TuningOptions, TuningToggle, type Tuned, type TuningPatch } from "./SessionBar.tsx";
import "./talk-tuning.css";

export function TalkTuning({ tuned, preferredModel, loading, onChange }: {
  tuned: Tuned;
  preferredModel?: string | null;
  /** The conversation is still being read: the place is kept, and nothing is said of it that may be wrong. */
  loading?: boolean;
  onChange(patch: TuningPatch): void;
}) {
  const options = useId();
  const at = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  // The lists its two choices open are drawn over the window, outside it (shell/Select.tsx).
  usePressAway(open, (pressed) => !!at.current?.contains(pressed) || !!pressed.closest(".choice-menu"), () => setOpen(false));
  return (
    <span ref={at} className="talk-tuning" data-loading={loading || undefined}>
      <ModelPicker model={tuned.model} preferred={preferredModel} onChange={(model) => onChange({ model })} />
      <TuningToggle tuned={tuned} expanded={open} controls={options} onToggle={() => setOpen((was) => !was)} />
      <TuningOptions id={options} tuned={tuned} hidden={!open} onChange={onChange} />
    </span>
  );
}
