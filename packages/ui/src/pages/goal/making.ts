/** Putting something new on a goal (docs/design/desk.md §17.2, §17.4): a page written there, files dropped in, an address
 * pasted or dragged. A page and a file go into the goal's folder; an address is saved in Links, as anywhere. What comes of
 * each is an item to list or to open (middle.ts). A failure is told, and nothing is answered. */
import { useMemo } from "react";
import type { GoalSummary } from "@zirma/module-goals/types";
import type { Clip } from "@zirma/module-links/types";
import { normalizeUrl, parseLinkPaste } from "@zirma/module-links/url";
import type { Client } from "../../api.ts";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/index.ts";
import { useTell, type Tell } from "../../shell/Tell.tsx";
import { useNotesAddresses, type NotesAddresses } from "../note/addresses.ts";
import { unfoldGroup } from "./folds.ts";
import { webItem } from "./middle.ts";
import { know, type NotesShared } from "./shared.ts";

/** No more files than this at once, as on the notes' own page (useNewPages.ts `DROP_MAX`). */
const FILES_MAX = 40;

export interface Making {
  /** A new page in the goal's folder, called `name` when it was said; or under a page of it. */
  page(name?: string, under?: string): Promise<string | null>;
  /** Each file as a page of the goal's folder. */
  files(files: readonly File[]): Promise<string[]>;
  /** The address in what was typed, pasted or dragged, saved in Links; `undo` takes that back, when it was not there
   * already. Null when there is no address in it. */
  link(said: string): Promise<{ item: string; undo?(): Promise<void> } | null>;
  /** The web page that shows, saved in Links by the title it has; only its address when Links cannot keep it (a page of
   * this computer). */
  web(url: string, title: string | undefined): Promise<string | null>;
}

/** `came`: a page was put in the folder. */
export function making(api: Pick<Client, "op">, notes: Pick<NotesAddresses, "drop">, tell: Pick<Tell, "say" | "failed">, folder: string, shared: NotesShared, came: () => void): Making {
  /** Made a moment ago: there, though no list has it yet. */
  const known = (page: string) => { know(shared, page); came(); return page; };
  return {
    async page(name, under = folder) {
      try {
        const { id } = (await api.op("note.create", { parent: under, title: name ?? t("notes.untitled") })).result as { id?: string };
        if (!id) return null;
        // Opened, its name is selected; left untouched, it is not kept.
        if (!name) shared.made.add(id);
        return known(id);
      } catch (error) { tell.failed(error); return null; }
    },
    async files(files) {
      const made: string[] = [];
      let failure: unknown = null;
      for (const file of files.slice(0, FILES_MAX)) {
        try { made.push(known((await notes.drop(file, folder)).id)); } catch (error) { failure ??= error; }
      }
      if (!made.length && failure) tell.failed(failure);
      else if (made.length < files.length) tell.say({ text: t("notes.home.droppedSome", { n: made.length, m: files.length - made.length }) });
      return made;
    },
    async link(said) {
      const paste = parseLinkPaste(said);
      if (!paste) return null;
      try {
        const { clip, existing } = (await api.op("link.save", { url: paste.url, ...(paste.title ? { sharedTitle: paste.title } : {}), ...(paste.note ? { note: paste.note } : {}) })).result as { clip: Clip; existing: boolean };
        return { item: webItem(clip.url), ...(existing ? {} : { undo: async () => { await api.op("link.remove", { id: clip.id }); } }) };
      } catch (error) { tell.failed(error); return null; }
    },
    async web(url, title) {
      if (!savable(url)) return webItem(url);
      try {
        const { clip } = (await api.op("link.save", { url, ...(title ? { title: title.slice(0, 300) } : {}) })).result as { clip: Clip };
        return webItem(clip.url);
      } catch (error) { tell.failed(error); return null; }
    },
  };
}
/** Whether Links can keep an address. */
const savable = (url: string) => { try { return !!normalizeUrl(url); } catch { return false; } };
export function useMaking({ id, folder }: Pick<GoalSummary, "id" | "folder">, shared: NotesShared): Making {
  const api = useClient(), notes = useNotesAddresses(), tell = useTell();
  return useMemo(() => making(api, notes, tell, folder, shared, () => unfoldGroup(id, "page")), [api, notes, tell, id, folder, shared]);
}
