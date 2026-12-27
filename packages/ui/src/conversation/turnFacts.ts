/** What a turn's record says, read without drawing: whether its run is still going, what it spent (tokens, cache,
 * cost) and in what words, where its reply stands (the dot beside it and its one working line), its steps (one a
 * tool call, a command with how it ended) and its thoughts (how long each took, and its words when kept). Turn.tsx
 * and SessionBar.tsx draw them. */
import type { CoreEvent, HandOff, Run, RunDoing } from "@zirma/protocol";
import { t } from "../i18n/index.ts";


export const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
/** 950, 1.2k, 34k, 1.3M */
export const compact = (n: number) => n < 1000 ? String(Math.round(n)) : n < 10_000 ? `${(n / 1000).toFixed(1)}k` : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`;
export const dollars = (n: number) => n <= 0 ? null : n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`;
export const took = (ms: number) => ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;

export interface Spent { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }
export const spent = (events: CoreEvent[]): Spent => events.reduce((sum, event) => ({
  input: sum.input + num(event.payload.input), output: sum.output + num(event.payload.output),
  cacheRead: sum.cacheRead + num(event.payload.cacheRead), cacheWrite: sum.cacheWrite + num(event.payload.cacheWrite),
  cost: sum.cost + num(event.payload.cost),
}), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
/** The lines of a usage tooltip: tokens in and out, cache, cost. */
export const spentLines = (total: Spent) => [
  `${t("stats.in")} ${total.input.toLocaleString()}`, `${t("stats.out")} ${total.output.toLocaleString()}`,
  ...(total.cacheRead > 0 ? [`${t("stats.cacheRead")} ${total.cacheRead.toLocaleString()}`] : []),
  ...(total.cacheWrite > 0 ? [`${t("stats.cacheWrite")} ${total.cacheWrite.toLocaleString()}`] : []),
  ...(total.cost > 0 ? [`${t("stats.cost")} $${total.cost.toFixed(4)}`] : []),
];

/** Where a reply stands, shown by the dot beside it, and the one line on what it is doing while it works. */
export type Phase = "idle" | "busy" | "waiting" | "failed";
/** The working line while a run's model is at work and no step runs: the tool whose call it is writing (then its
 * step takes over, under the same name; a question to the user is not one); with words already showing, nothing more; else waiting for the model's
 * answer to begin, or thinking (also when the engine does not say). */
export function doingLabel(doing: RunDoing | undefined, live: string | undefined): string | null {
  // Asking the user is not shown as a step (steps(), below), and its question shows by itself.
  if (doing?.kind === "tool" && doing.label !== "Ask") return doing.label;
  if (live) return null;
  return t(doing?.kind === "waiting" ? "run.waiting" : "run.thinking");
}

/** `thinking`: the working line says the model is thinking (a thought being written then stands in its place). */
export function phase(run: Run, live: string | undefined, runSteps: Array<{ label: string; about: string; status: string; command: boolean }>, held: boolean, doing?: RunDoing): { dot: Phase; label: string | null; thinking?: true } {
  if (run.request) return { dot: "waiting", label: null };
  switch (run.state) {
    // Held: the turn before it waits on the user, so this one starts when they answer, not by itself.
    case "queued": return held ? { dot: "waiting", label: t("run.held") } : { dot: "busy", label: t("run.queued") };
    case "cancelling": return { dot: "busy", label: t("run.cancelling") };
    case "running": {
      const step = runSteps.findLast((candidate) => candidate.status === "started");
      if (step) return { dot: "busy", label: step.command ? step.about : step.label };
      const label = doingLabel(doing, live);
      const thinking = label !== null && doing?.kind !== "waiting" && !(doing?.kind === "tool" && doing.label !== "Ask");
      return { dot: "busy", label, ...(thinking ? { thinking } : {}) };
    }
    case "failed": case "interrupted": return { dot: "failed", label: null };
    default: return { dot: "idle", label: null };
  }
}

export interface Step {
  id: string; label: string; about: string; status: string;
  /** A command: its exit code once it ended (null: it was stopped), how long it ran, and the end of what it printed. */
  command: boolean; exit?: number | null; ms?: number; output?: string;
}

/** The work an event handed to a development session, and the event's id; null for any other. */
export function handOffOf(event: CoreEvent): (HandOff & { id: string }) | null {
  const { project, name, brief } = event.payload;
  if (event.kind !== "run.handoff" || typeof brief !== "string" || !brief) return null;
  return { id: event.id, project: typeof project === "string" ? project : null, name: typeof name === "string" ? name : null, brief };
}

/** What a run handed over: one a project, the last it wrote (a second brief for the same project puts the first right). */
export function handOffs(activity: CoreEvent[]): Array<HandOff & { id: string }> {
  const last = new Map<string | null, HandOff & { id: string }>();
  for (const event of activity) {
    const hand = handOffOf(event);
    if (hand) last.set(hand.project, hand);
  }
  return [...last.values()];
}

/** The pages a run put a link to (`show_view`), each once, in the order it did. */
export function shownViews(activity: CoreEvent[]): Array<{ key: string; module: string; view: string }> {
  const seen = new Map<string, { key: string; module: string; view: string }>();
  for (const event of activity) {
    if (event.kind !== "run.view") continue;
    const module = String(event.payload.module ?? ""), view = String(event.payload.view ?? "");
    if (module && view) seen.set(`${module}.${view}`, { key: `${module}.${view}`, module, view });
  }
  return [...seen.values()];
}

/** Steps of a run, one line per tool call, at its latest status. */
export function steps(activity: CoreEvent[]): Step[] {
  const byStep = new Map<string, Step>();
  for (const event of activity) {
    if (event.kind !== "run.step") continue;
    const id = String(event.payload.step);
    const exit = event.payload.exit;
    byStep.set(id, {
      id, label: String(event.payload.label ?? event.payload.tool), about: String(event.payload.about ?? ""), status: String(event.payload.status),
      // A command by its kind, whatever the engine calls its shell; steps from before kinds were kept say `bash`.
      command: event.payload.kind === "command" || event.payload.tool === "bash",
      ...(typeof exit === "number" || exit === null ? { exit } : {}),
      ...(typeof event.payload.ms === "number" ? { ms: event.payload.ms } : {}),
      ...(typeof event.payload.output === "string" ? { output: event.payload.output } : {}),
    });
  }
  return [...byStep.values()].filter((step) => step.label !== "Ask");
}

/** One of a run's thoughts as it was recorded (`run.thought`, docs/design/thinking.md §4.5): its number within the
 * run, how long it took, when it ended, and its words when there are any (`cut`: how many characters before them
 * were not kept). No words: the model handed none over, or they were dropped after `THOUGHT_DAYS`. */
export interface Thought { id: number; ms: number; at: string; text?: string; cut?: number }

/** How long a thought's words are kept (core upkeep.ts `OUTPUT_DAYS`). */
export const THOUGHT_DAYS = 30;

function thoughtOf(event: CoreEvent): Thought | null {
  const id = event.payload.thought;
  if (event.kind !== "run.thought" || typeof id !== "number" || !Number.isInteger(id)) return null;
  const { text, cut } = event.payload;
  return { id, ms: num(event.payload.ms), at: event.at, ...(typeof text === "string" && text ? { text, ...(typeof cut === "number" && cut > 0 ? { cut } : {}) } : {}) };
}

/** A run's thoughts, each once, in the order they ended. */
export function thoughts(activity: CoreEvent[]): Thought[] {
  const byId = new Map<number, Thought>();
  for (const event of activity) {
    const thought = thoughtOf(event);
    if (thought) byId.set(thought.id, thought);
  }
  return [...byId.values()];
}

/** A development session gives no line to a thought shorter than this (docs/design/thinking.md 4.2). With real
 * models half a session's thoughts took under a second: one sentence saying what the step right under it shows. A
 * chat's one line a turn still counts them and shows their words. */
export const THOUGHT_LINE_MS = 1000;

/** What a run did, as a development session lists it, in the order it did it: each step where it began, each thought
 * of `THOUGHT_LINE_MS` or longer where it ended. */
export type Did = { step: Step } | { thought: Thought };
export function course(activity: CoreEvent[]): Did[] {
  const stepOf = new Map(steps(activity).map((step) => [step.id, step]));
  const thoughtBy = new Map(thoughts(activity).map((thought) => [thought.id, thought]));
  const did: Did[] = [];
  for (const event of activity) {
    if (event.kind === "run.step") {
      const id = String(event.payload.step), step = stepOf.get(id);
      if (step && stepOf.delete(id)) did.push({ step });
    } else if (event.kind === "run.thought") {
      const id = Number(event.payload.thought), thought = thoughtBy.get(id);
      if (thought && thoughtBy.delete(id) && thought.ms >= THOUGHT_LINE_MS) did.push({ thought });
    }
  }
  return did;
}

/** "Thought for 12 seconds": how long thinking took, written as a step's time is (`took`), in the language's own words. */
export function thoughtFor(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return t("run.thought", { s: ms < 9950 ? (ms / 1000).toFixed(1) : seconds });
  return t("run.thoughtMin", { m: Math.floor(seconds / 60), s: seconds % 60 });
}
