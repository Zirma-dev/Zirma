/** One press of send, taken to the home node (docs/design/send-once.md §3.2). The words may answer a turn's question,
 * join a turn at work, or start a turn of their own, and the node may say the first of these is no longer possible.
 * What happens then is decided here and nowhere else, for the conversation page, the ask bar and the quick talk alike.
 *
 * The rule: the words go another way only when the home node says plainly that it did not take them. When it cannot
 * be told (no answer, an answer that is not whole, "delivery unknown"), sending stops and the caller keeps the words:
 * sent another way, words that did arrive would be carried out twice.
 *
 * Every request of one send carries the send's id, so the node takes each of them once however often it arrives. */
import type { Run, SubmitRunRequest, ViewContext } from "@zirma/protocol";
import { ApiError, type Client } from "../api.ts";

export interface Send {
  /** One per press of send (`newRequestId()`); every way the words go carries it. */
  id: string;
  text: string;
  conversation?: string;
  context?: ViewContext;
  files?: string[];
  tuning?: Pick<SubmitRunRequest, "model" | "thinking" | "speed">;
  /** The turn these words may go into in place of starting one. Words alone: never with files or links. */
  into?: { answer: Run } | { working: Run };
  /** The conversation may be gone (the quick talk remembers one): then a new one. */
  orNew?: boolean;
}

/** Where the words went. `run`: the turn they answered or joined, by its id; or the turn they started. */
export type Delivered = { as: "answer" | "added"; run: string } | { as: "turn"; run: Run };

/** The request of a send that is on its way: an answer, words added to a turn, a turn in the send's conversation, or
 * (`new`) a turn in a new one because that conversation is gone. */
export type Step = "answer" | "added" | "turn" | "new";

/** A send the home node could not be reached for, and the request that was on its way then. */
export interface Unsent { send: Send; step: Step }

const said = (error: unknown, status: number, ...codes: string[]) =>
  error instanceof ApiError && error.status === status && codes.includes(error.code ?? "");

const first = (send: Send): Step => (!send.into ? "turn" : "answer" in send.into ? "answer" : "added");

/** Where the words go when the home node refused `step` with `error`; null when they go nowhere else. */
function after(send: Send, step: Step, error: unknown): Step | null {
  // The turn stopped waiting, or asks something else by now: the words follow it as the next message.
  if (step === "answer") return said(error, 409, "state", "conflict") ? "turn" : null;
  // It just finished. Any other refusal stays a failure: 503 `delivery_unknown` may have arrived, and an id used for
  // two different sentences (409 `conflict`) is a mistake in the code that must show.
  if (step === "added") return said(error, 409, "not_running") ? "turn" : null;
  // Only a conversation that is not there any more is given up for a new one, and only where the caller allows it.
  if (step === "turn") return send.orNew && send.conversation && said(error, 404, "missing") ? "new" : null;
  return null;
}

async function request(api: Client, send: Send, step: Step): Promise<Delivered> {
  const { into } = send;
  if (step === "answer" && into && "answer" in into) {
    await api.respond(into.answer.id, into.answer.request!.id, send.text, send.id);
    return { as: "answer", run: into.answer.id };
  }
  if (step === "added" && into && "working" in into) {
    await api.steer(into.working.id, send.text, send.id);
    return { as: "added", run: into.working.id };
  }
  const { run } = await api.submit(send.text, step === "new" ? undefined : send.conversation, send.context, send.files, send.tuning, send.id);
  return { as: "turn", run };
}

const unsent = new WeakMap<object, Unsent>();
/** What a failed `deliver` left unsent because the home node could not be reached: handed back to `deliver`, the same
 * request goes out again as it was, and the node, which takes a request id once, answers it from its record if it
 * did arrive (send-once.md §3.5). Nothing for any other failure: "delivery unknown" is for the user to look at first. */
export const unsentOf = (error: unknown): Unsent | undefined => (typeof error === "object" && error !== null ? unsent.get(error) : undefined);

/** `from`: the request to begin at, for a send handed back by `unsentOf`. */
export function deliver(api: Client, send: Send & { into?: undefined }, from?: Step): Promise<Extract<Delivered, { as: "turn" }>>;
export function deliver(api: Client, send: Send, from?: Step): Promise<Delivered>;
export async function deliver(api: Client, send: Send, from: Step = first(send)): Promise<Delivered> {
  let step = from;
  for (;;) {
    try { return await request(api, send, step); }
    catch (error) {
      const next = after(send, step, error);
      if (!next) {
        if (error instanceof ApiError && error.status === 0) unsent.set(error, { send, step });
        throw error;
      }
      step = next;
    }
  }
}

/** What an entry keeps beside the words it put back in its box after the home node could not be reached. Sent again
 * with the box as it was, they are the same send: the request that was on its way goes out again under its id, so
 * words that did arrive the first time are not carried out twice. With anything in the box changed, it is a new send.
 * `box`: what the user would have to change for it to be another message (the words, the files, where it goes). */
export function resending() {
  let kept: { box: string; unsent: Unsent } | null = null;
  const same = (box: unknown): Unsent | null => (kept?.box === JSON.stringify(box) ? kept.unsent : null);
  return {
    /** The send that goes out again for this box, if one does: for what the entry shows meanwhile. */
    pending: same,
    async deliver(api: Client, box: unknown, fresh: () => Send): Promise<Delivered> {
      const again = same(box);
      kept = null;
      try { return await (again ? deliver(api, again.send, again.step) : deliver(api, fresh())); }
      catch (error) {
        const left = unsentOf(error);
        if (left) kept = { box: JSON.stringify(box), unsent: left };
        throw error;
      }
    },
  };
}
