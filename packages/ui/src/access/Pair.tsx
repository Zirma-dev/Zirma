/** Shown on a device that reached the home node through Tailscale but is not paired (docs/research/remote-access.md).
 * The QR code on the Mac links here with `?pair=<code>`, so scanning pairs at once; otherwise the code is typed.
 * On an iPhone the app on the home screen shares nothing with the browser it was added from, so pairing in the browser
 * would only have to be done again there: the page says how to add it, and it pairs when opened from the home screen.
 * The home node answers with the device token in an HttpOnly cookie, so this page never sees it.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DeviceKind } from "@zirma/protocol";
import { useClient } from "../client.tsx";
import { Figure } from "../shell/Figure.tsx";
import { t } from "../i18n/index.ts";
import "../views/settings/settings.css";
import { Wordmark } from "../brand/Wordmark.tsx";
import { useProblem } from "../shell/Problem.tsx";
import { Icon } from "../shell/icons.tsx";
import { isIos, standalone } from "../shell/platform.ts";
import { store, stored } from "../stored.ts";

/** A name and kind the user would recognise in the Mac's device list. */
function thisDevice(): { name: string; kind: DeviceKind } {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return { name: "iPhone", kind: "phone" };
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return { name: "iPad", kind: "browser" };
  if (/Android/.test(agent)) return { name: /Mobile/.test(agent) ? "Android" : "Android tablet", kind: /Mobile/.test(agent) ? "phone" : "browser" };
  if (/Macintosh/.test(agent)) return { name: "Mac", kind: "browser" };
  if (/Windows/.test(agent)) return { name: "Windows", kind: "browser" };
  return { name: "Browser", kind: "browser" };
}

/** The code this device paired with. An iPhone's home-screen app opens at the address it was added from for good, with
 * the code in it: once spent, it is not tried again (each wrong try counts against the code open then). */
const SPENT = "zirma.pairedWith";

/** The pairing code in the address, unless this device has used it. */
function codeInLink(): string | null {
  const code = new URLSearchParams(location.search).get("pair");
  return code && code !== stored(SPENT) ? code : null;
}

/** In an iPhone's browser: how to put Zirma on the home screen. The icon opens this very address, with the code in it,
 * because the home node leaves the start address out of this page's manifest (server http.ts, FOR_PAIRING). */
function AddToHome({ onHere }: { onHere(): void }) {
  return (
    <main className="boot pair">
      <Figure state="hello" size={88} />
      <Wordmark />
      <h1 className="pair-title">{t("pair.home.title")}</h1>
      <p className="quiet">{t("pair.home.sub")}</p>
      <ol className="pair-steps">
        <li><span>{t("pair.home.share")}</span><Icon name="share" /></li>
        <li><span>{t("pair.home.add")}</span><Icon name="down" /></li>
        <li><span>{t("pair.home.open")}</span></li>
      </ol>
      <button type="button" className="set-button ghost" onClick={onHere}>{t("pair.home.here")}</button>
    </main>
  );
}

export function Pair({ onPaired }: { onPaired: () => void }) {
  const api = useClient();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useProblem();
  const tried = useRef(false);
  const [adding, setAdding] = useState(() => !!codeInLink() && isIos() && !standalone());

  const pair = (value: string) => {
    if (!value.trim()) return;
    setBusy(true);
    setError(null);
    const device = thisDevice();
    api.pair(value, device.name, device.kind).then(() => {
      store(SPENT, value);
      // Drop the spent code from the address.
      history.replaceState(null, "", location.pathname);
      onPaired();
    }, (reason: Error) => { setBusy(false); setError(reason); });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on load: a pairing code in the address
  useEffect(() => {
    if (adding || tried.current) return;
    tried.current = true;
    const fromLink = codeInLink();
    if (fromLink) { setCode(fromLink); pair(fromLink); }
  }, [adding]);

  const submit = (event: FormEvent) => { event.preventDefault(); pair(code); };

  if (adding) return <AddToHome onHere={() => setAdding(false)} />;
  return (
    <main className="boot pair">
      <Figure state={busy ? "flow" : error ? "error" : "hello"} size={88} />
      <Wordmark />
      <h1 className="pair-title">{t("pair.title")}</h1>
      <p className="quiet">{t("pair.sub")}</p>
      <p className="quiet small pair-how">{t("pair.how")}</p>
      <form className="pair-form" onSubmit={submit}>
        <input className="pair-code" value={code} onChange={(event) => setCode(event.target.value)} aria-label={t("pair.code")}
          placeholder="ABCD-EFGH" autoCapitalize="characters" autoComplete="one-time-code" autoCorrect="off" spellCheck={false} maxLength={12} disabled={busy} />
        <button type="submit" className="set-button" disabled={busy || !code.trim()}>{busy ? t("pair.working") : t("pair.submit")}</button>
      </form>
      {error && <p className="problem small" role="alert">{error}</p>}
    </main>
  );
}
