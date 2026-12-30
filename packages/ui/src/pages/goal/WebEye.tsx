/** A web page's eye, in the ask bar at the foot of its sheet in a goal's middle (docs/design/desk.md §17.5): shut
 * while Zirma may not read what the page says, open once the user let it, for this site in this goal only (the goal's
 * `reads:`). It says what the home node has: a press is sent, and the eye changes once that is kept, so one that could
 * not be never looks shut while Zirma may still read. The first time a shut eye shows, a tip over it says what a press
 * does, until the eye is pressed or the tip closed (on this device, for good); while the bar's own first tip (over its
 * +) is up, it waits, so the two never lie over each other. */
import { useState, useSyncExternalStore } from "react";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { usePagePick, usePagesTip } from "../../shell/pagePick.ts";
import { store, stored } from "../../stored.ts";

const TIP_KEY = "zirma.tip.desk-eye";
const listeners = new Set<() => void>();
let tipGone = stored(TIP_KEY) === "1";
function dismissTip(): void {
  if (tipGone) return;
  tipGone = true;
  store(TIP_KEY, "1");
  for (const listener of listeners) listener();
}
const useTip = () => !useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => tipGone);

export function WebEye({ site, open, set }: { site: string; open: boolean; set(open: boolean): Promise<void> }) {
  /** The site a press is being kept for. */
  const [saving, setSaving] = useState<string | null>(null);
  const busy = saving === site;
  const press = async () => {
    dismissTip();
    if (busy) return;
    setSaving(site);
    try { await set(!open); } finally { setSaving((now) => (now === site ? null : now)); }
  };
  // One first-time tip at a time: the bar's own, over its + (shell/pagePick.ts), goes first.
  const pick = usePagePick();
  const pagesFirst = usePagesTip() && !!pick?.offer;
  const tip = useTip() && !open && !pagesFirst;
  const what = t(open ? "desk.web.eye.open" : "desk.web.eye.shut", { site });
  return (
    <span className="dk-eye-wrap">
      {tip && (
        <span className="dk-eye-tip" role="note">
          <span>{t("desk.web.eye.tip")}</span>
          <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={dismissTip} aria-label={t("common.close")}><Icon name="close" /></button>
        </span>
      )}
      <button type="button" className="icon-btn dk-eye" aria-pressed={open} aria-busy={busy || undefined} aria-label={what} title={what} onMouseDown={(event) => event.preventDefault()}
        onClick={() => void press()}>
        <Icon name={open ? "eye" : "eyeShut"} />
      </button>
    </span>
  );
}
