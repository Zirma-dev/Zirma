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

const said = (error: unknown, status: number, ...codes: string[]) =>
  error instanceof ApiError && error.status === status && codes.includes(error.code ?? "");

/** A turn of their own. Only a conversation that is not there any more (404 `missing`) is given up for a new one. */
async function turn(api: Client, send: Send): Promise<Delivered> {
  const submit = (conversation?: string) => api.submit(send.text, conversation, send.context, send.files, send.tuning, send.id);
  try { return { as: "turn", run: (await submit(send.conversation)).run }; }
  catch (error) {
    if (!send.orNew || !send.conversation || !said(error, 404, "missing")) throw error;
    return { as: "turn", run: (await submit()).run };
  }
}

export function deliver(api: Client, send: Send & { into?: undefined }): Promise<Extract<Delivered, { as: "turn" }>>;
export function deliver(api: Client, send: Send): Promise<Delivered>;
export async function deliver(api: Client, send: Send): Promise<Delivered> {
  const { into } = send;
  if (!into) return turn(api, send);
  if ("answer" in into) {
    try {
      await api.respond(into.answer.id, into.answer.request!.id, send.text, send.id);
      return { as: "answer", run: into.answer.id };
    } catch (error) {
      // The turn stopped waiting, or asks something else by now: the words follow it as the next message.
      if (!said(error, 409, "state", "conflict")) throw error;
      return turn(api, send);
    }
  }
  try {
    await api.steer(into.working.id, send.text, send.id);
    return { as: "added", run: into.working.id };
  } catch (error) {
    // It just finished. Any other refusal stays a failure: 503 `delivery_unknown` may have arrived, and an id used for
    // two different sentences (409 `conflict`) is a mistake in the code that must show.
    if (!said(error, 409, "not_running")) throw error;
    return turn(api, send);
  }
}
