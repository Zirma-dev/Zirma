/** On the row of a line whose words could not be read because the model has no quota left, or is too busy to say which
 * (docs/design/one-line.md 2.6): asks whether an API the user has connected should read them instead, and has it done
 * there. The user is charged for it, so nothing goes to one before the press; and it is this line that moves to it, the
 * next one is read by the user's own model again. Nothing where no other API is connected, or the words failed for
 * another reason. */
import type { Run } from "@zirma/protocol";
import { outOfQuota } from "../conversation/otherApi.ts";
import { useOtherApi } from "../conversation/useOtherApi.tsx";
import { t } from "../i18n/index.ts";
import type { Read } from "../reads.ts";
import { useRead } from "../useRead.ts";
import type { Said } from "./said.ts";
import "./eventSlip.css";

/** What the run's conversation is set to: null while it is on the user's own model. A line's conversation is kept out
 * of the chats the state lists, so it is asked for; once for each run, since an API the user moved it to may have no
 * quota left either. */
const ranOn = ({ id, conversationId }: Run): Read<{ model: string | null }> => ({
  key: `line-model ${id}`,
  run: async (api) => ({ model: (await api.conversation(conversationId, { runs: [] })).conversation.model }),
});

export function ReadWithApi({ todo, run, said }: { todo: string; run: Run; said: Said }) {
  const out = outOfQuota(run);
  const on = useRead(out ? ranOn(run) : null).data;
  return out && on && said.again ? <Ask run={run} ranOn={on.model} preferredModel={said.preferredModel} again={() => said.again?.(todo, "api")} /> : null;
}

function Ask({ run, ...how }: { run: Run } & Parameters<typeof useOtherApi>[1]) {
  const other = useOtherApi(run, how);
  return other && (
    <span className="todo-slip" data-api>
      <span className="todo-slip-what">{t("todo.api")}</span>
      <span className="todo-slip-api">
        {other.choice}
        <span className="keep-drop"><button type="button" className="keep" disabled={other.busy} onClick={other.go}>{t("todo.api.go")}</button></span>
      </span>
    </span>
  );
}
