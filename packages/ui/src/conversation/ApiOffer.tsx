import type { Run } from "@zirma/protocol";
import { t } from "../i18n/index.ts";
import { useOtherApi, type TryAgain } from "./useOtherApi.tsx";

/** Under a turn whose model has no quota left, or is too busy to say which (docs/design/talk-views.md §2.1 3): asks
 * whether an API the user has connected should answer it instead. It costs them money, so nothing moves to one until
 * they say so. Not there when no other API is connected. */
export function ApiOffer({ run, ...how }: TryAgain & { run: Run }) {
  const other = useOtherApi(run, how);
  return other && (
    <div className="failure-offer">
      <p>{t("run.api")}</p>
      {other.choice}
      <button type="button" className="failure-act" disabled={other.busy} onClick={other.go}>{t("run.api.go")}</button>
    </div>
  );
}
