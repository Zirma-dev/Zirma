/** What a goal's main thread is drawn with (docs/design/desk.md §17.3): which conversation it is, what stands in it before
 * anything is said, what each of its turns draws under it and what the user said in one. Inside.tsx makes it, ChatSheet.tsx
 * hands it to the conversation that is the thread. Any other conversation of the goal draws only `given`. */
import { createContext, type ReactNode } from "react";
import type { TurnShown } from "../../conversation/Conversation.tsx";

export interface Thread {
  /** Null while nothing has been said in it. */
  id: string | null;
  blank: ReactNode;
  under(turn: TurnShown): ReactNode;
  said(runId: string): string | undefined;
  /** Under a turn of any other conversation of the goal: what Zirma put in the goal, or took off it, on the user's word. */
  given(turn: TurnShown): ReactNode;
}
export const ThreadContext = createContext<Thread | null>(null);
