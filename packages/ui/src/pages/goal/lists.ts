/** What is a goal's (docs/design/desk.md §17.1, §17.7): its two lists, as the home node says them with what was done here
 * since (benchBook.ts); and what is its own without being on a list, the pages of its folder and the conversations begun
 * in it. */
import { useEffect, useMemo } from "react";
import type { GoalHands, GoalSummary, GoalItems } from "@zirma/module-goals/types";
import type { NotePage } from "@zirma/module-notes/types";
import type { QueryResponse, StateResponse, ThingConversation } from "@zirma/protocol";
import { query } from "../../reads.ts";
import { useRead } from "../../useRead.ts";
import { listsNow, listsRead, type GoalBenches } from "./benchBook.ts";
import { useBooksVersion } from "./useBenches.ts";

/** Both the folder summary and the note containing the lists can change independently. */
export const goalNotes = (state: StateResponse) => `${state.revisions?.goal} ${state.revisions?.note}`;

interface ListsOf {
  /** Undefined until they are read. */
  lists: GoalItems | undefined;
  /** Why they could not be read, while there is nothing to show. */
  failed: unknown;
  again(): void;
}
export function useLists(goal: GoalBenches): ListsOf {
  const version = useBooksVersion();
  const input = { id: goal.id };
  const { data: answer, failed, again } = useRead<QueryResponse<GoalItems>>({
    // A copied goal may have the same id. Keep the cached answer with the library that requested it.
    ...query<QueryResponse<GoalItems>>("goal.items", { ...input, library: goal.library }, {
      follows: goalNotes, looked: true,
      after: (event) => event.kind === "goal.benches" && event.subject === `goal:${goal.id}`,
    }),
    run: (api) => api.queryAt<GoalItems>("goal.items", input),
  });
  const data = answer?.result;
  useEffect(() => { if (answer) listsRead(goal, answer.result, answer.cursor); }, [goal, answer, version]);
  const lists = useMemo(() => listsNow(goal, data), [goal, data, version]);
  return { lists, failed: lists ? null : failed, again: () => void again() };
}

/** Whether a page is one of a goal's own: in its folder, at any depth, and not its overview, one of its workbenches, its
 * own file, one of Zirma's or a folder that only holds others. The folder on the shelf says how many there are. */
export const ownPage = (page: NotePage, goal: Pick<GoalSummary, "folder" | "page">, covers: ReadonlySet<string>): boolean =>
  page.file !== false && !page.zirma && page.id.startsWith(`${goal.folder}/`) && !covers.has(page.id) && page.id !== goal.page;

const handsChange = (state: StateResponse) => `${state.revisions?.goal} ${state.revisions?.todo} ${(state.automations ?? []).map((one) => `${one.id} ${one.enabled} ${one.nextAt}`).join()}`;
/** A goal's work by whose hands it is in (modules/goals hands.ts): its to-dos and its automations, read again when
 * either list changes, here, on their own pages or by Zirma. */
export const useHands = (goal: string) => useRead<GoalHands>(query("goal.hands", { id: goal }, {
  follows: handsChange, looked: true, after: (event) => event.kind === "part.put" || event.kind === "part.taken",
}));

/** When a conversation starts, ends or says something. */
const chatsChange = (state: StateResponse) => `${state.conversations.length} ${state.conversations.reduce((latest, one) => (one.updatedAt > latest ? one.updatedAt : latest), "")}`;
const NO_CHATS: readonly ThingConversation[] = [];
/** The conversations begun in a goal: on its overview, its main thread, or a page of its folder. */
export function useChatsIn(goal: string): readonly ThingConversation[] {
  return useRead<readonly ThingConversation[]>(query("goal.chats", { id: goal }, { follows: chatsChange })).data ?? NO_CHATS;
}
