/** Adding a place (docs/design/links.md §4.1): one field, as the one on top of the page. Words find what is kept in
 * Links, sites first, and a press pins one; an address is pinned as it is, under a name if one is given. Enter pins
 * the address, or the first link found. */
import { useMemo, useState, type FormEvent } from "react";
import type { LinkOp, Place } from "@zirma/module-links/types";
import { normalizeUrl, parseLinkPaste } from "@zirma/module-links/url";
import { t } from "../../i18n/index.ts";
import { Icon } from "../../shell/icons.tsx";
import type { Runner } from "../../shell/useRun.ts";
import { siteOf } from "../../site.ts";
import { Mark } from "./LinkRows.tsx";
import { SiteIcon } from "./linkControls.tsx";
import { searchItems, searchWords, type Item } from "./linkTree.ts";

/** No more than this of what words find: more words find fewer. */
const FOUND_MAX = 40;
/** A tile's name is no longer than this (link.pin). */
const NAME_MAX = 60;

/** The address typed or pasted, with the title a share carried; also one only the home node's own rule takes, such as
 * a bare number address. */
function addressIn(text: string): { url: string; title?: string } | null {
  const pasted = parseLinkPaste(text);
  if (pasted) return pasted;
  try { return { url: normalizeUrl(text) }; } catch { return null; }
}

export function PlaceAdd({ items, places, pathOf, op, onDone }: {
  /** Everything kept in Links. */
  items: readonly Item[];
  /** What is on top already. */
  places: readonly Place[];
  /** The category a link is in, in words. */
  pathOf(item: Item): string;
  op: Runner<LinkOp>;
  /** One was pinned. */
  onDone(): void;
}) {
  const [said, setSaid] = useState("");
  const [name, setName] = useState("");
  const address = addressIn(said);
  const words = searchWords(address && /https?:\/\//i.test(said) ? "" : said);
  const there = useMemo(() => new Set(places.map((place) => place.url)), [places]);
  const sitesFirst = useMemo(() => [...items].sort((a, b) => Number(b.kind === "place") - Number(a.kind === "place")), [items]);
  const found = words.length ? searchItems(sitesFirst, words, pathOf).slice(0, FOUND_MAX) : [];

  const pin = (item: Item) => item.kind === "place"
    ? op.run("link.place", { id: item.id, pinned: true }, onDone)
    : op.run("link.pin", { url: item.url, title: item.title.slice(0, NAME_MAX) }, onDone);

  const enter = (event: FormEvent) => {
    event.preventDefault();
    if (op.busy) return;
    if (address) {
      const title = name.trim() || address.title?.slice(0, NAME_MAX);
      void op.run("link.pin", { url: address.url, ...(title ? { title } : {}) }, onDone);
      return;
    }
    const first = found.find((item) => !there.has(item.url));
    if (first) void pin(first);
  };

  return <>
    <form className="lk-add" onSubmit={enter}>
      <input value={said} onChange={(event) => setSaid(event.target.value)} placeholder={t("links.place.find")} aria-label={t("links.place.find")} autoFocus spellCheck={false} maxLength={2000} />
      {address && <>
        <input className="short" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("links.place.nameNew")} aria-label={t("links.place.nameNew")} maxLength={NAME_MAX} />
        <button type="submit" disabled={op.busy}>{t("links.pin")}</button>
      </>}
    </form>
    {!!found.length && <ul className="lk-add-found" aria-label={t("page.links")}>
      {found.map((item) => {
        const on = there.has(item.url);
        return <li key={item.id} className="lr-row">
          <button type="button" className="lr-open" disabled={on || op.busy} title={item.url} onClick={() => void pin(item)}>
            <SiteIcon icon={item.kind === "place" ? item.place.icon : item.clip.icon} fallback={<Mark url={item.url} title={item.title} />} />
            <span className="lr-text">
              <span className="lr-title">{item.title}</span>
              <span className="lr-sub">{[siteOf(item.url) ?? item.url, pathOf(item)].filter(Boolean).join(" · ")}</span>
            </span>
            {on && <span className="lk-add-there" role="img" aria-label={t("links.site.pinned")}><Icon name="check" /></span>}
          </button>
        </li>;
      })}
    </ul>}
    {!!words.length && !found.length && !address && <p className="lk-add-none">{t("links.place.none")}</p>}
  </>;
}
