/** Which pages a model may be told of (docs/design/google-mcp.md §3): a page with words of a guarded account in it, or in
 * a name in its path, is not there for an AI service that may not be told of that account (core `mayTell`). A page is told
 * whole or not at all, but for the lines of the page about the user (layer.ts), which every conversation is told at its start. */
import { createHash } from "node:crypto";
import { inSight, mayTell, nameRef, wordsIn, type World } from "@zirma/module-kit";
import { plainWords } from "./layer-store.ts";
import { NOTE_MODULE } from "./follow.ts";

export const refOfPage = (id: string) => `${NOTE_MODULE}:${id}`;
export const nameOfPage = (id: string) => nameRef(refOfPage(id));
/** The names in a page's path that these words have in them. */
export const namesSaid = (id: string, words: string) => id.split("/").flatMap((name, nth, all) => (words.includes(name) ? [nameOfPage(all.slice(0, nth + 1).join("/"))] : []));
/** A line or a heading of a page, by its words without its sources. */
export const lineOfPage = (id: string, words: string) => `${refOfPage(id)}#${createHash("sha256").update(plainWords(words)).digest("hex").slice(0, 16)}`;

/** What a page says: its words, what it has of other things (a goal's page: its links), and the names in its path. */
export const pageRefs = (id: string): string[] => wordsIn(refOfPage(id));
/** Of these pages, the ones that are there for who is being told. */
export const pagesSeen = <T extends { id: string }>(world: World, pages: readonly T[]): T[] => inSight(world, pages, (page) => pageRefs(page.id));
/** These pages are told of now, by name or with their words. */
export const tellPages = (world: World, ids: readonly string[]): boolean => mayTell(world, ...ids.flatMap(pageRefs));
