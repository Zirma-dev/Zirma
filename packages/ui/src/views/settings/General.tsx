/** Settings → General: the name and language (shared by every device), and what this device prefers:
 * light or dark, text size, send key, the Mac app's window size and the phone dock's shortcuts (after
 * pi-web's Settings › General, github.com/agegr/pi-web, MIT).
 */
import { useId, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { useClient } from "../../client.tsx";
import { desktop, WINDOW_SIZES, type DefaultWindowSize } from "../../desktop.ts";
import { LOCALE_INFO, LOCALES, setLocale, t, useLocale, type Locale } from "../../i18n/index.ts";
import { SEND_KEYS, setDockShortcut, setSendKey, setTextSize, TEXT_SIZES, useDockShortcuts, useSendKey, useTextSize } from "../../prefs.ts";
import type { Read } from "../../reads.ts";
import { origin, setAppearance, useAppearance, type Appearance } from "../../scheme.ts";
import { PHONE, useMedia } from "../../shell/layout.ts";
import { Select } from "../../shell/Select.tsx";
import { SHOW_FIRST_RUN } from "../../firstRunEvent.ts";
import { MOD } from "../../shell/platform.ts";
import type { NamePreference } from "../../shell/page.ts";
import { said, useProblem } from "../../shell/Problem.tsx";
import { useRead } from "../../useRead.ts";

export type { NamePreference };
export interface GeneralProps extends NamePreference {
  dockOptions: ReadonlyArray<{ key: string; title: string }>;
}
export { SHOW_FIRST_RUN };

/** Each language named in itself. */
const LANGUAGES = LOCALES.map((id) => ({ id, label: LOCALE_INFO[id].name, lang: LOCALE_INFO[id].tag }));
const APPEARANCES: Appearance[] = ["system", "light", "dark"];

const CHOICE_STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function moveChoice(event: KeyboardEvent<HTMLSpanElement>) {
  const step = CHOICE_STEPS[event.key];
  if (!step) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  const next = buttons[(current + step + buttons.length) % buttons.length];
  next.focus();
  next.click();
}

function ChoiceRow<T extends string>({ label, note, options, value, onChoose, className }: {
  label: string;
  note?: string;
  options: ReadonlyArray<{ id: T; label: string; lang?: string }>;
  value: T;
  onChoose: (value: T, event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className ? `set-row ${className}` : "set-row"}>
      <span className="set-name" id={id}>{label}</span>
      {note && <span className="set-note" id={`${id}-note`}>{note}</span>}
      <span className="set-end">
        <span className="chips set-chips" role="radiogroup" aria-labelledby={id}
          aria-describedby={note ? `${id}-note` : undefined} onKeyDown={moveChoice}>
          {options.map((option) => (
            <button type="button" key={option.id} className="chip" role="radio" aria-checked={value === option.id}
              tabIndex={value === option.id ? 0 : -1} lang={option.lang}
              onClick={(event) => onChoose(option.id, event)}>{option.label}</button>
          ))}
        </span>
      </span>
    </div>
  );
}

/** Only the Mac app has a window of its own to size. Read again when the window comes back to the front: it may stand on
 * another screen by then, with room for more or less. */
const WINDOW: Read<DefaultWindowSize | null> | null = desktop?.window ? { key: "app window-size", run: () => desktop!.window!.size(), looked: true } : null;

/** The size the Mac app's window opens at when nothing is remembered. Choosing one, the chosen one too, makes the window
 * that size at once. */
function WindowSizeRow({ onProblem }: { onProblem: (reason: unknown) => void }) {
  const read = useRead(WINDOW);
  if (read.failed) return <p className="problem small" role="alert">{said(read.failed)}</p>;
  if (!read.data) return null;
  const { size, width, height } = read.data;
  const choose = async (next: typeof size) => {
    onProblem(null);
    try { await desktop?.window?.setSize(next); } catch (reason) { onProblem(reason); }
    await read.again();
  };
  return (
    <ChoiceRow label={t("settings.windowSize")} note={t("settings.windowSize.note", { width, height })} value={size} onChoose={(next) => void choose(next)}
      options={WINDOW_SIZES.map((id) => ({ id, label: t(`settings.windowSize.${id}`) }))} />
  );
}

export function General({ name: savedName, saveName, dockOptions }: GeneralProps) {
  const api = useClient();
  const phone = useMedia(PHONE);
  const dockShortcuts = useDockShortcuts();
  const locale = useLocale();
  const appearance = useAppearance();
  const textSize = useTextSize();
  const sendKey = useSendKey();
  const [error, setError] = useProblem();
  const [draftName, setDraftName] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  const name = draftName ?? savedName ?? "";
  const canSaveName = !!name.trim() && name.trim() !== savedName && !savingName;
  const submitName = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSaveName) return;
    setSavingName(true);
    setError(null);
    try {
      await saveName(name.trim());
      setDraftName(null);
    } catch (reason) {
      setError(reason);
    } finally {
      setSavingName(false);
    }
  };

  const chooseLanguage = (next: Locale) => {
    // The UI switches at once; the home node keeps it, and every device follows.
    setLocale(next);
    api.settings({ locale: next }).catch((reason: Error) => setError(reason));
  };

  return (
    <section className="set-section set-general">
      <h2>{t("settings.general")}</h2>
      {error && <p className="problem small" role="alert">{error}</p>}
      <section className="set-group" aria-labelledby="settings-personal">
        <header className="set-group-head">
          <h3 id="settings-personal">{t("settings.personal")}</h3>
          <p>{t("settings.personal.note")}</p>
        </header>
        <div className="set-rows">
          <form className="set-row set-preferred-name" onSubmit={submitName} aria-busy={savingName}>
            <label className="set-name" htmlFor="preferred-name">{t("settings.preferredName")}</label>
            <div className="set-end">
              <input id="preferred-name" className="model-input" autoComplete="nickname" maxLength={80}
                value={name} disabled={savingName} onChange={(event) => {
                  setDraftName(event.target.value === savedName ? null : event.target.value);
                }} />
              <button type="submit" className="set-button" disabled={!canSaveName}>{t("settings.save")}</button>
            </div>
          </form>
          <ChoiceRow className="set-language" label={t("settings.language")} options={LANGUAGES} value={locale} onChoose={chooseLanguage} />
        </div>
      </section>
      <section className="set-group" aria-labelledby="settings-device">
        <header className="set-group-head"><h3 id="settings-device">{t("settings.device")}</h3></header>
        <div className="set-rows">
          <ChoiceRow label={t("settings.appearance")} value={appearance} onChoose={(id, event) => setAppearance(id, origin(event))}
            options={APPEARANCES.map((id) => ({ id, label: t(`settings.appearance.${id}`) }))} />
          <ChoiceRow label={t("settings.textSize")} value={textSize} onChoose={setTextSize}
            options={TEXT_SIZES.map((id) => ({ id, label: t(`settings.textSize.${id}`) }))} />
          <ChoiceRow label={t("settings.sendKey")} value={sendKey} onChoose={setSendKey}
            note={t(sendKey === "enter" ? "settings.sendKey.enter.note" : "settings.sendKey.mod.note", { mod: MOD })}
            options={SEND_KEYS.map((id) => ({ id, label: id === "enter" ? "Enter" : `${MOD}Enter` }))} />
          <WindowSizeRow onProblem={setError} />
          {phone && dockShortcuts.map((shortcut, place) => {
            const id = `dock-shortcut-${place + 1}`, name = t("settings.dockShortcut", { n: place + 1 });
            // What the other place holds is not offered again.
            const offered = dockOptions.filter((page) => page.key === shortcut || !dockShortcuts.includes(page.key));
            return (
              <div className="set-row set-dock-shortcut" key={id}>
                <label className="set-name" htmlFor={id}>{name}</label>
                <span className="set-end">
                  <Select className="model-select field-select" id={id} label={name} value={shortcut} onChange={(next) => setDockShortcut(place, next)}
                    options={[
                      { value: "", label: t("settings.dockShortcut.none") },
                      ...(shortcut && !offered.some((page) => page.key === shortcut) ? [{ value: shortcut, label: t("settings.dockShortcut.unavailable"), disabled: true }] : []),
                      ...offered.map((page) => ({ value: page.key, label: page.title })),
                    ]} />
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <div className="set-row set-walkthrough">
        <span className="set-name">{t("settings.firstRun")}</span>
        <span className="set-end">
          <button type="button" className="set-button ghost" onClick={() => window.dispatchEvent(new Event(SHOW_FIRST_RUN))}>{t("settings.firstRun.again")}</button>
        </span>
      </div>
    </section>
  );
}
