import { randomBytes } from "node:crypto";

/** Short, URL-safe and random enough for a single user's world. */
export function newId(): string {
  return randomBytes(9).toString("base64url");
}

export const iso = (ms: number) => new Date(ms).toISOString();

/** An id a device makes up for one request, so the same request sent twice is carried out once (runs.ts, commands.ts). */
export const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;
