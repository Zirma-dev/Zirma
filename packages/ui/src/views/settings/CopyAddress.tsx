/** A button that copies an address and says so for a moment; where the browser will not copy, the address to select. */
import { useEffect, useState } from "react";
import { t } from "../../i18n/index.ts";
import { copyText, type Copied } from "../../shell/CopyButton.tsx";

export function CopyAddress({ url, label, primary = false }: { url: string; label: string; primary?: boolean }) {
  const [status, setStatus] = useState<"ready" | Copied>("ready");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus("ready"), 1500);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = async () => {
    setStatus(await copyText(url));
  };

  if (status === "manual") {
    return <label className="quiet small">{t("devices.manualCopy")} <input type="text" readOnly value={url}
      autoFocus onFocus={(event) => event.currentTarget.select()} /></label>;
  }
  return <button type="button" className={primary ? "set-button" : "set-button ghost"} onClick={() => void copy()}>
    {status === "copied" ? t("devices.copied") : label}
  </button>;
}
