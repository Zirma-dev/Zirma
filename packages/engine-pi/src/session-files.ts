/** Where the engine keeps a conversation: Pi's own session files, and which turn each of its leaves is (turns.ts). */
import { rm } from "node:fs/promises";
import { join } from "node:path";

/** A conversation's id, as part of a path. */
export const THREAD = /^[A-Za-z0-9_-]{1,64}$/;

export function sessionFiles(sessions: string, thread: string): { dir: string; record: string } {
  if (!THREAD.test(thread)) throw new Error("Invalid thread");
  return { dir: join(sessions, thread), record: join(sessions, `${thread}.turns.json`) };
}

/** Removes them. Only when no process has the session open. */
export async function dropSession(sessions: string, thread: string): Promise<void> {
  const { dir, record } = sessionFiles(sessions, thread);
  await Promise.all([rm(dir, { recursive: true, force: true }), rm(record, { force: true })]);
}
