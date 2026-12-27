/** Settings → Devices (docs/research/remote-access.md). On the Mac: one switch that has Tailscale Serve reach Zirma,
 * the address, adding a device step by step (AddDevice.tsx), and the device list. On another device: just itself, and
 * a way to disconnect.
 */
import { Fragment, useState } from "react";
import type { DeviceInfo, RemoteResponse } from "@zirma/protocol";
import { AddDevice } from "./AddDevice.tsx";
import { CopyAddress } from "./CopyAddress.tsx";
import { WebLockSetting } from "./WebLockSetting.tsx";
import { useClient } from "../../client.tsx";
import { DevAccessApproval } from "../dev/DevAccessApproval.tsx";
import { RequestDevAccess } from "../dev/RequestDevAccess.tsx";
import { Logo } from "../../brand/Logo.tsx";
import { intlLocale, t, type Key } from "../../i18n/index.ts";
import { disablePush, enablePush, pushSupport } from "../../notices/push.ts";
import { quietly } from "../../failure.ts";
import { useProblem } from "../../shell/Problem.tsx";
import { failureWhy } from "../../failure.ts";

type Local = Extract<RemoteResponse, { local: true }>;

const when = (iso: string) => new Date(iso).toLocaleString(intlLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function DeviceRow({ device, onRevoke, onDev }: { device: DeviceInfo; onRevoke?: () => void; onDev?: (enabled: boolean) => void }) {
  const [confirming, setConfirming] = useState(false);
  const dev = !!device.scopes?.includes("dev");
  return (
    <>
      <div className="set-row">
        <span className="set-name">{device.name}</span>
        <span className="set-note">
          {t(`devices.kind.${device.kind}` as Key)} · {device.lastSeenAt ? t("devices.seen", { when: when(device.lastSeenAt) }) : t("devices.never")}
          {device.via ? ` · ${device.via}` : ""}
          {device.push ? ` · ${t("push.on")}` : ""}
        </span>
        {onRevoke && (
          <span className="set-end">
            <button type="button" className="set-button ghost" onClick={() => setConfirming(true)}>{t("devices.revoke")}</button>
          </span>
        )}
      </div>
      {onDev && (
        <div className="set-row sub">
          <span className="set-name">{t("devices.dev")}</span>
          <span className="set-note">{t("devices.dev.note")}</span>
          <span className="set-end">
            <button type="button" className="switch" role="switch" aria-checked={dev} aria-label={t("devices.dev.label", { name: device.name })} onClick={() => onDev(!dev)} />
          </span>
        </div>
      )}
      {confirming && onRevoke && (
        <div className="set-flow">
          {t("devices.revoke.confirm")}
          <div className="set-actions">
            <button type="button" className="set-button" onClick={() => { setConfirming(false); onRevoke(); }}>{t("devices.revoke")}</button>
            <button type="button" className="set-button ghost" onClick={() => setConfirming(false)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** On the Mac. */
function Manage({ remote, onChange, onError }: { remote: Local; onChange(): Promise<unknown>; onError(problem: unknown): void }) {
  const api = useClient();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  const fail = (reason: Error) => onError(reason);

  const toggle = () => {
    setBusy(true);
    onError(null);
    setAdding(false);
    api.setRemote(!remote.enabled).then(onChange, fail).finally(() => setBusy(false));
  };
  const revoke = (id: string) => api.revokeDevice(id).then(onChange, fail);

  const ts = remote.tailscale;
  return (
    <>
      <div className="set-rows">
        <div className="set-row has-logo">
          <span className="set-logo" data-k="gray"><Logo name="tailscale" /></span>
          <span className="set-name">{t("devices.remote")}</span>
          <span className="set-note">{t("devices.remote.note")}</span>
          <span className="set-end">
            {remote.serving && <span className="set-status on">{t("settings.status.connected")}</span>}
            <button type="button" className="switch" role="switch" aria-checked={remote.enabled} aria-label={t("devices.remote")}
              disabled={busy || (!remote.enabled && !ts.running)} onClick={toggle} />
          </span>
        </div>
        {remote.enabled && !adding && (ts.installed && !ts.running
          ? <p className="problem small">{t("devices.ts.loggedOut")}</p>
          : remote.error && !remote.enableUrl && <p className="problem small">{remote.error}</p>)}

        {remote.serving && remote.url && (
          <div className="set-row sub">
            <span className="set-name">{t("devices.address")}</span>
            <span className="set-note dev-url">{remote.url}</span>
            <span className="set-end">
              <CopyAddress key={remote.url} url={remote.url} label={t("devices.copy")} />
            </span>
          </div>
        )}
      </div>

      {adding
        ? <AddDevice remote={remote} onChange={onChange} onClose={() => setAdding(false)} />
        : <div className="set-actions"><button type="button" className="set-button" onClick={() => { onError(null); setAdding(true); }}>{t("devices.pair")}</button></div>}

      {typeof remote.webLockEnabled === "boolean" && <WebLockSetting enabled={remote.webLockEnabled} onChange={onChange} />}

      <h3 className="set-sub">{t("devices.list")}</h3>
      <div className="set-rows">
        <div className="set-row">
          <span className="set-name">{t("devices.thisMac")}</span>
          <span className="set-note">{t("devices.thisMac.note")}</span>
        </div>
        {remote.devices.map((device) => (
          <Fragment key={device.id}>
            <DeviceRow device={device} onRevoke={() => void revoke(device.id)}
              onDev={device.devAccessRequested ? undefined : (enabled) => void api.deviceScope(device.id, { scope: "dev", enabled }).then(onChange, fail)} />
            {device.devAccessRequested && <DevAccessApproval device={device} onDecision={onChange} />}
          </Fragment>
        ))}
        {!remote.devices.length && <p className="quiet small dev-none">{t("devices.none")}</p>}
      </div>
      {remote.devices.length > 0 && <p className="quiet small">{t("devices.scope")}</p>}
    </>
  );
}

/** On another device. */
/** Push notifications on this device: a notice nobody takes within seconds (you are away from the Mac) comes here. */
function Notifications({ device }: { device: DeviceInfo }) {
  const api = useClient();
  const [on, setOn] = useState(!!device.push);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useProblem();
  const support = pushSupport();
  const toggle = () => {
    setBusy(true);
    setSaid(null);
    (on ? disablePush(api) : enablePush(api)).then(
      () => setOn(!on),
      (reason: Error) => setSaid(reason.message === "denied" ? t("push.denied") : t("push.failed", { error: failureWhy(reason) })),
    ).finally(() => setBusy(false));
  };
  const test = () => {
    setSaid(null);
    api.pushTest().then((result) => setSaid(result.accepted ? t("push.sent") : t("push.notSent")), (reason: Error) => setSaid(reason));
  };
  return (
    <>
      <div className="set-row">
        <span className="set-name">{t("push.title")}</span>
        <span className="set-note">{support === "homeScreen" ? t("push.homeScreen") : support === "unsupported" ? t("push.unsupported") : support === "denied" && !on ? t("push.denied") : t("push.note")}</span>
        <span className="set-end">
          {on && support === "ok" && <button type="button" className="set-button ghost" onClick={test}>{t("push.test")}</button>}
          <button type="button" className="switch" role="switch" aria-checked={on} aria-label={t("push.title")}
            disabled={busy || (!on && support !== "ok")} onClick={toggle} />
        </span>
      </div>
      {said && <p className="set-message" role="status">{said}</p>}
    </>
  );
}

function Self({ device, onChange }: { device: DeviceInfo; onChange(): Promise<unknown> }) {
  const api = useClient();
  const [confirming, setConfirming] = useState(false);
  const forget = () => quietly(disablePush(api), "best-effort").then(() => api.forgetDevice()).finally(() => location.reload());
  return (
    <>
      <p className="quiet small">{t("devices.self.note")}</p>
      <div className="set-rows">
        <DeviceRow device={device} />
        <div className="set-row device-access">
          <span className="set-name">{t("devices.dev")}</span>
          <span className="set-note">{t("devices.dev.note")}</span>
          <div className="set-end">
            {device.scopes?.includes("dev") ? <span className="set-status on">{t("devices.dev.allowed")}</span>
              : device.devAccessRequested === undefined ? <span className="quiet small">{t("dev.needsScope")}</span>
              : <RequestDevAccess pending={device.devAccessRequested} onRequested={onChange} />}
          </div>
        </div>
        <Notifications device={device} />
      </div>
      {confirming ? (
        <div className="set-flow">
          {t("devices.forget.confirm")}
          <div className="set-actions">
            <button type="button" className="set-button" onClick={() => void forget()}>{t("devices.forget")}</button>
            <button type="button" className="set-button ghost" onClick={() => setConfirming(false)}>{t("common.cancel")}</button>
          </div>
        </div>
      ) : (
        <div className="set-actions"><button type="button" className="set-button ghost" onClick={() => setConfirming(true)}>{t("devices.forget")}</button></div>
      )}
    </>
  );
}

/** `onChange`: something changed here, or may have: the devices are read again, and it settles once they are. */
export function Devices({ remote, onChange }: { remote: RemoteResponse | null; onChange(): Promise<unknown> }) {
  const [error, setError] = useState<string | null>(null);
  if (!remote) return null;
  return (
    <section className="set-section">
      <h2>{remote.local ? t("devices.title") : t("devices.self")}</h2>
      {remote.local && <p className="quiet">{t("devices.sub")}</p>}
      {error && <p className="problem small" role="alert">{error}</p>}
      {remote.local ? <Manage remote={remote} onChange={onChange} onError={setError} /> : <Self device={remote.device} onChange={onChange} />}
    </section>
  );
}
