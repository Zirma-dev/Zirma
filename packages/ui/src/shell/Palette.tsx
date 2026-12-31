import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type SetStateAction } from "react";
import { t, type Key } from "../i18n/index.ts";
import type { FoundConversation } from "@zirma/protocol";
import { query as moduleQuery, type Read } from "../reads.ts";
import { heldCursor } from "./inPlace.ts";
import { useRead } from "../useRead.ts";
import { findContent, findItems, findSaid, type ContentSources, type FindItem, type FindSources } from "./find.ts";
import { Icon } from "./icons.tsx";
import { MicButton } from "../voice/MicButton.tsx";
import { appendDictation } from "../voice/wav.ts";

type Item = Omit<FindItem, "kind"> & { kind: FindItem["kind"] | "ask" };
type Kind = Item["kind"];

export interface PaletteProps {
  find: FindSources;
  /** The things on the pages: todos, events, saved links, letters. */
  content: ContentSources;
  /** Ask Zirma in words: the text becomes a message in the open conversation (or a new one). */
  onAsk(text: string): void;
  onClose(): void;
}

interface Section { kinds: readonly Kind[]; title: Key }

/** The goals' kinds: under the pages, and before everything while the user is among the goals. */
const GOALS: readonly Section[] = [
  { kinds: ["view"], title: "shelf.recent" },
  { kinds: ["goal", "bench"], title: "page.goals" },
];

/** Where each other kind is listed, and under which heading. Places and folders share one. */
const PLACES: readonly Section[] = [
  { kinds: ["page"], title: "pal.pages" },
  { kinds: ["command"], title: "pal.commands" },
];
const THINGS: readonly Section[] = [
  { kinds: ["todo"], title: "page.todos" },
  { kinds: ["event"], title: "page.calendar" },
  { kinds: ["folder", "place"], title: "links.places" },
  { kinds: ["category", "link"], title: "page.links" },
  { kinds: ["mail"], title: "page.mail" },
  { kinds: ["note"], title: "page.notes" },
  { kinds: ["conversation"], title: "pal.conversations" },
];

const SECTIONS = [...PLACES, ...GOALS, ...THINGS], GOALS_FIRST = [...GOALS, ...PLACES, ...THINGS];

/** One letter is in nearly everything said: too little to search the conversations by. (One character of Chinese is a
 * word.) */
const LONE_LETTER = /^[\x00-\x7f]$/;

const NONE: never[] = [];

/** What the home node finds for the words, read a moment after typing stops (reads.ts: an answer for words since
 * changed never shows, and it is read again when what it follows changes while the palette is open). What was found
 * for the words before stays until the new words' is in, so the list does not jump at each key. Nothing while there
 * are no words, for words not searched (`read` gives null), or when it could not be read. */
function useSearched<T>(query: string, read: (q: string) => Read<T[]> | null): T[] {
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(query.trim()), 120);
    return () => window.clearTimeout(timer);
  }, [query]);
  const wanted = asked ? read(asked) : null;
  const searched = useRead(wanted);
  const [found, setFound] = useState<T[]>(NONE);
  const next = !wanted || searched.failed ? NONE : Array.isArray(searched.data) ? searched.data : found;
  if (next !== found) setFound(next);
  return query.trim() ? next : NONE;
}

type NoteHit = { id: string; title: string; line: string };

/** ⌘K, anywhere, like Spotlight: one field in the middle of the window that finds a page, a command, a goal, a todo,
 * an event, a letter, a site, a saved link, a note or a conversation, and opens it; or, at the foot, says the words to
 * Zirma. What is listed is grouped by kind, with the best match on top. It is the one search of the app: the top bar's
 * button and the phone's sheet open it too. The ask bar under the page is for talking to Zirma (`/`). */
export function Palette({ find, content, onAsk, onClose }: PaletteProps) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // The cursor goes back where it was once this is put away with nothing chosen.
  const [giveBack] = useState(heldCursor), chosen = useRef(false);
  useEffect(() => {
    input.current?.focus();
    chosen.current = false;
    return () => { if (!chosen.current) giveBack(); };
  }, [giveBack]);

  // The words of the notes, and what was said in conversations, are not in the state: they are searched on the home node.
  // The notes' follow the notes; what was said, the conversations.
  const notes = useSearched<NoteHit>(query, (q) => (content.notes ? moduleQuery<NoteHit[]>("note.search", { q, limit: 6 }) : null));
  const said = useSearched<FoundConversation>(query, (q) => (LONE_LETTER.test(q) ? null : {
    key: `core said ${q}`, run: async (api) => (await api.findConversations(q)).conversations, follows: (state) => state.conversations,
  }));

  // What each goal keeps from outside its folder is not in the state either: read once there are words.
  const { data: kept } = useRead(query.trim() && content.goals ? content.goals.kept : null);

  const { top, groups, items } = useMemo(() => {
    const q = query.trim();
    const named = findItems(query, find), sections = content.goals?.here ? GOALS_FIRST : SECTIONS;
    // What a goal keeps that is in Links or the notes too is one row: the goal's while the user is among the goals, else theirs.
    const saved = content.links?.(query, named) ?? [], ofGoals = content.goals?.find(query, kept) ?? [];
    const [first, second] = content.goals?.here ? [ofGoals, saved] : [saved, ofGoals];
    const there = new Set(first.map((item) => item.same).filter(Boolean));
    const found = [
      ...named, ...findContent(query, content), ...first, ...second.filter((item) => !item.same || !there.has(item.same)),
      // A goal's workbench is a page of the notes that is not listed among them (modules.ts `coverPages`).
      ...notes.filter((hit) => !content.covers?.has(hit.id) && !ofGoals.some((item) => item.same === hit.id)).map((hit): FindItem => ({
        kind: "note", id: `note:${hit.id}`, label: hit.title, detail: [content.goals?.goalOf(hit.id), hit.line].filter(Boolean).join(" · ") || undefined, icon: "write", run: () => content.onOpen("note.list", hit.id),
      })),
      ...findSaid(query, said, named, content),
    ];
    // The best match: what Enter opens. A page or command named outright, else the first thing found in the order
    // the sections show them; what does not have the words in its name after what does, and a conversation only when
    // nothing else matches, as in the ask bar.
    const ordered = sections.flatMap(({ kinds }) => found.filter((item) => kinds.includes(item.kind)));
    const things = ordered.filter((item) => item.kind !== "conversation");
    const best = q ? things.find((item) => !item.loose) ?? things[0] ?? ordered[0] : undefined;
    const groups = sections.map(({ kinds, title }) => ({ title, items: ordered.filter((item) => kinds.includes(item.kind) && item !== best) }))
      .filter((group) => group.items.length);
    const ask: Item | undefined = q ? { kind: "ask", id: "ask", label: t("pal.ask", { text: q }), icon: "chat", run: () => onAsk(q) } : undefined;
    // Nothing found: the words go to Zirma, the only row.
    const items: Item[] = [...(best ? [best] : []), ...groups.flatMap((group) => group.items), ...(ask ? [ask] : [])];
    return { top: best, groups, items };
  }, [query, find, content, onAsk, notes, said, kept]);

  /** New words: the first row is chosen again. */
  const setWords = (next: SetStateAction<string>) => { setQuery(next); setIndex(0); };
  useEffect(() => { list.current?.querySelector(`#pal-${index}`)?.scrollIntoView({ block: "nearest" }); }, [index]);

  const choose = (item: Item | undefined) => { if (!item) return; chosen.current = true; onClose(); item.run(); };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setIndex((current) => Math.min(items.length - 1, current + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setIndex((current) => Math.max(0, current - 1)); }
    else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); choose(items.at(-1)?.kind === "ask" ? items.at(-1) : undefined); }
    else if (event.key === "Enter") { event.preventDefault(); choose(items[index]); }
    else if (event.key === "Escape") { event.preventDefault(); onClose(); }
  };

  let n = 0;
  const row = (item: Item) => {
    const at = n++;
    return (
      <li key={item.id}>
        <button type="button" id={`pal-${at}`} role="option" aria-selected={at === index} data-kind={item.kind}
          onMouseMove={() => setIndex(at)} onClick={() => choose(item)}>
          {item.mark ?? <Icon name={item.icon} />}
          <span className="pal-label">{item.label}</span>
          {item.detail && <small>{item.detail}</small>}
          {item.unread && <i className="mark" data-k="ok" role="img" aria-label={t("nav.unreadReply")} />}
          {item.kind === "ask" ? <kbd>{at === index ? "↵" : "⌘↵"}</kbd> : item.hint ? <kbd>{at === index ? "↵" : item.hint}</kbd> : at === index ? <kbd>↵</kbd> : null}
        </button>
      </li>
    );
  };
  const ask = items.at(-1)?.kind === "ask" ? items.at(-1) : undefined;

  return (
    <div className="palette" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="pal" role="dialog" aria-modal="true" aria-label={t("pal.label")}>
        <span className="with-mic pal-field">
          <Icon name="search" />
          <input ref={input} value={query} onChange={(event) => setWords(event.target.value)} onKeyDown={onKey}
            placeholder={t("pal.placeholder")} aria-label={t("pal.label")}
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[index] ? `pal-${index}` : undefined} />
          <MicButton className="small" onText={(words) => { setWords((now) => appendDictation(now, words)); input.current?.focus(); }} />
        </span>
        <ul id="palette-list" role="listbox" ref={list}>
          {top && <li className="pal-head" role="presentation">{t("pal.top")}</li>}
          {top && row(top)}
          {groups.map((group) => [
            <li key={`h:${group.title}`} className="pal-head" role="presentation">{t(group.title)}</li>,
            ...group.items.map(row),
          ])}
          {ask && <li className="pal-head" role="presentation">{t("pal.zirma")}</li>}
          {ask && row(ask)}
        </ul>
      </div>
    </div>
  );
}
