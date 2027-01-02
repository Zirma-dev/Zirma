import { useState } from "react";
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

/** Under a turn whose model has no quota left, or is too busy to say which (docs/design/talk-views.md §2.1 3): asks
 * whether an API the user has connected should answer it instead. It costs them money, so nothing moves to one until
 * they say so. Not there when no other API is connected. */
export function ApiOffer({ run, ranOn, preferredModel, again }: TryAgain & { run: Run }) {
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
  return (
    <div className="failure-offer">
      <p>{t("run.api")}</p>
      <Select className="pick" label={t("run.api.model")} value={name} disabled={busy} onChange={setPicked}
        options={apis.map((one) => ({ value: nameOf(one), label: `${one.name} · ${one.provider}`, short: one.name }))}
        icon={mark ? <Logo name={mark} /> : <Icon name="model" />} />
      <button type="button" className="failure-act" disabled={busy} onClick={go}>{t("run.api.go")}</button>
    </div>
  );
}
