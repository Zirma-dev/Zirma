/** Trying a failed turn again on another API (docs/design/talk-views.md §2.1 3): which one, the choice of another, and
 * the press that moves its conversation there and asks again. It costs the user money, so nothing goes to an API before
 * that press. Shared by what asks about it: under the turn (ApiOffer.tsx), and on the row of a line whose words could
 * not be read (shell/ReadWithApi.tsx). */
import { useState, type ReactNode } from "react";
import type { Run } from "@zirma/protocol";
import { Logo, modelMark } from "../brand/Logo.tsx";
import { useClient } from "../client.tsx";
import { MODELS } from "../coreReads.ts";
import { t } from "../i18n/index.ts";
import { Icon } from "../shell/icons.tsx";
import { Select } from "../shell/Select.tsx";
import { useTell } from "../shell/Tell.tsx";
import { store, stored } from "../stored.ts";
import { useRead } from "../useRead.ts";
import { nameOf, otherApis } from "./otherApi.ts";

/** The API taken the last time, on this device: offered first the next. */
const LAST_KEY = "zirma.api.last";

/** What a failed turn can be tried again with, where it can be. */
export interface TryAgain {
  /** The model it ran on (`provider/id`), when it is known. */
  ranOn?: string | null;
  preferredModel?: string | null;
  again(): unknown;
}

/** Null when no other API is connected, or while the models are being read. */
export function useOtherApi(run: Run, { ranOn, preferredModel, again }: TryAgain): { choice: ReactNode; busy: boolean; go(): void } | null {
  const api = useClient();
  const tell = useTell();
  const models = useRead(MODELS).data?.models ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const apis = otherApis(models, { ranOn, last: stored(LAST_KEY), preferred: preferredModel });
  const model = apis.find((one) => nameOf(one) === picked) ?? apis[0];
  if (!model) return null;
  const name = nameOf(model), mark = modelMark(name);
  const go = () => {
    setBusy(true);
    api.updateConversation(run.conversationId, { model: name })
      .then(() => { store(LAST_KEY, name); return again(); })
      .catch((error: unknown) => tell.failed(error, { retry: go }))
      .finally(() => setBusy(false));
  };
  const choice = (
    <Select className="pick api-pick" label={t("run.api.model")} value={name} disabled={busy} onChange={setPicked}
      options={apis.map((one) => ({ value: nameOf(one), label: `${one.name} · ${one.provider}`, short: one.name }))}
      icon={mark ? <Logo name={mark} /> : <Icon name="model" />} />
  );
  return { choice, busy, go };
}
