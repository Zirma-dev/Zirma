/** Settings → Devices, on the Mac: adding a phone or another computer, one step at a time. The home node sees when
 * Tailscale is on here and on the other device (addDevice.ts), so a step ticks itself and the next one opens; someone
 * who has both already starts at the code. Going there turns remote access on. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DeviceInfo, PairingCode, RemoteResponse } from "@zirma/protocol";
import { useClient } from "../../client.tsx";
import { quietly } from "../../failure.ts";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import { useProblem } from "../../shell/Problem.tsx";
import { CopyAddress } from "./CopyAddress.tsx";
import { Qr } from "./Qr.tsx";
import { stepAt, TARGETS, theirs, type Step, type Target } from "./addDevice.ts";

type Local = Extract<RemoteResponse, { local: true }>;

/** Tailscale's download page picks the right store for the device that opens it (App Store, Play, Mac, Windows). */
const TAILSCALE_DOWNLOAD = "https://tailscale.com/download";
/** How often Tailscale is asked again while a step waits for it. */
const LOOK_MS = 3000;

export function AddDevice({ remote, onChange, onClose }: { remote: Local; onChange(): Promise<unknown>; onClose(): void }) {
  const api = useClient();
  const [target, setTarget] = useState<Target>("ios");
  const [went, setWent] = useState<Step | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useProblem();
  /** The devices there were when the guide opened: one that is not among them has just been added. */
  const [before, setBefore] = useState(() => new Set(remote.devices.map((device) => device.id)));
  const ts = remote.tailscale;
  const joined: DeviceInfo | undefined = remote.devices.find((device) => !before.has(device.id));
  const step = stepAt(ts, target, went);
  const other = theirs(ts, target);

  // Tailscale tells nobody when it is signed in to here or on the phone: it is asked while a step waits for that.
  const look = useRef(onChange);
  look.current = onChange;
  const waits = !joined && step !== 3;
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(() => { if (!document.hidden) void quietly(look.current(), "best-effort"); }, LOOK_MS);
    return () => clearInterval(timer);
  }, [waits]);

  /** Remote access on, and a code. One at a time: a second code would end the first. */
  const asking = useRef(false);
  const prepare = async () => {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const now = remote.serving ? remote : await api.setRemote(true);
      setPairing(now.local && now.serving ? await api.pairingCode() : null);
      if (!remote.serving) await onChange();
    } catch (error) {
      setProblem(error);
    } finally {
      asking.current = false;
      setBusy(false);
    }
  };
  const ready = !joined && step === 3;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once each time the last step opens
  useEffect(() => { if (ready && !pairing) void prepare(); }, [ready]);
  // Back from Tailscale's page, where HTTPS was allowed: tried again without being asked.
  const enableUrl = ready ? remote.enableUrl : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only while that page is what is waited for
  useEffect(() => {
    if (!enableUrl) return;
    const back = () => void prepare();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [enableUrl]);
  // A code that ran out goes away; the button for a new one stays.
  useEffect(() => {
    if (!pairing) return;
    const expire = setTimeout(() => setPairing(null), Date.parse(pairing.expiresAt) - Date.now());
    return () => clearTimeout(expire);
  }, [pairing]);

  const phone = target !== "computer";
  const minutes = pairing ? Math.max(1, Math.round((Date.parse(pairing.expiresAt) - Date.now()) / 60_000)) : 0;
  const account = ts.owner ?? t("devices.add.sameAccount");

  const row = (at: Step, name: string, note: string | null, body: ReactNode) => {
    const state = at < step ? "done" : at === step ? "now" : "later";
    return (
      <li className="add-step" data-state={state} aria-current={state === "now" ? "step" : undefined}>
        <span className="add-mark" aria-hidden="true">{state === "done" ? <Icon name="check" /> : at}</span>
        {state === "done" && at === 2
          ? <button type="button" className="add-name" onClick={() => setWent(2)}>{name}</button>
          : <span className="add-name">{name}</span>}
        {state === "done" && note && <span className="add-note">{note}</span>}
        {state === "now" && <div className="add-body">{body}</div>}
      </li>
    );
  };

  if (joined) {
    return (
      <div className="set-hero add-device" role="status">
        <div className="add-joined"><Icon name="check" /><b>{t("devices.add.joined", { name: joined.name })}</b></div>
        {joined.kind === "phone" && <p className="quiet small">{t("devices.add.push")}</p>}
        <div className="set-actions">
          <button type="button" className="set-button" onClick={onClose}>{t("devices.add.finish")}</button>
          <button type="button" className="set-button ghost" onClick={() => { setBefore(new Set(remote.devices.map((device) => device.id))); setPairing(null); setWent(2); }}>{t("devices.add.another")}</button>
        </div>
      </div>
    );
  }

  return (
    <section className="set-hero add-device" aria-label={t("devices.pair")}>
      <div className="add-head">
        <span className="chips set-chips" role="radiogroup" aria-label={t("devices.pair")}>
          {TARGETS.map((one) => (
            <button type="button" key={one} className="chip" role="radio" aria-checked={target === one}
              onClick={() => { setTarget(one); setWent(null); }}>{t(`devices.add.${one}`)}</button>
          ))}
        </span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}><Icon name="close" /></button>
      </div>
      <ol className="add-steps">
        {row(1, t("devices.add.mac"), ts.owner, ts.installed ? <p>{t("devices.add.mac.signIn")}</p> : (
          <>
            <p>{t("devices.add.mac.install")}</p>
            <div className="set-actions"><a className="set-button" href={TAILSCALE_DOWNLOAD} target="_blank" rel="noopener noreferrer">{t("devices.ts.install")}</a></div>
          </>
        ))}
        {row(2, t(phone ? "devices.add.phone" : "devices.add.other"), other?.online ? other.name : null, (
          <>
            {other && !other.online ? <p>{t("devices.add.asleep", { name: other.name })}</p>
              : phone ? <div className="add-scan"><Qr text={TAILSCALE_DOWNLOAD} /><p>{t("devices.add.phone.how", { account })}</p></div>
              : <p>{t("devices.add.other.how", { account })}</p>}
            <div className="set-actions">
              {!phone && !(other && !other.online) && <CopyAddress url={TAILSCALE_DOWNLOAD} label={t("devices.add.copyDownload")} />}
              <button type="button" className="set-button ghost" onClick={() => setWent(3)}>{t("devices.add.already")}</button>
            </div>
          </>
        ))}
        {row(3, t(phone ? "devices.add.scan" : "devices.add.link"), null, pairing ? (
          <>
            <div className="add-scan">
              {phone && pairing.url && <Qr text={pairing.url} />}
              <div className="add-code">
                <p>{t(`devices.add.${target}.open`)}</p>
                <span className="dev-code">{pairing.code}</span>
                <span className="quiet small">{t("devices.pair.expires", { min: minutes })}</span>
              </div>
            </div>
            <div className="set-actions">
              {pairing.url && <CopyAddress key={pairing.url} url={pairing.url} label={t("devices.pair.copyLink")} primary={!phone} />}
              <button type="button" className="set-button ghost" disabled={busy} onClick={() => void prepare()}>{t("devices.pair.new")}</button>
            </div>
            <button type="button" className="add-back" onClick={() => setWent(2)}>{t("devices.add.stuck")}</button>
          </>
        ) : busy ? <p className="quiet" role="status">{t("devices.add.preparing")}</p> : enableUrl ? (
          <>
            <p>{t("devices.add.https")}</p>
            <div className="set-actions">
              <a className="set-button" href={enableUrl} target="_blank" rel="noopener noreferrer">{t("devices.add.https.open")}</a>
              <button type="button" className="set-button ghost" onClick={() => void prepare()}>{t("devices.add.again")}</button>
            </div>
          </>
        ) : (
          <>
            {(problem || remote.error) && <p className="problem small" role="alert">{problem || remote.error}</p>}
            <div className="set-actions"><button type="button" className="set-button" onClick={() => void prepare()}>{t(problem || remote.error ? "devices.add.again" : "devices.pair.new")}</button></div>
          </>
        ))}
      </ol>
    </section>
  );
}
