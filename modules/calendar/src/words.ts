/** What a change to the calendar is called, in the user's language: the words of a proposal's step and of a change on
 * its way to Google. */
import { localeTag, type Locale } from "@zirma/module-kit";
import { daysFrom, WEEKDAYS, type Repeat, type Weekday } from "./repeat.ts";
import type { CalendarWhen } from "./types.ts";
import type { AddInput, DeleteInput, EditInput, MoveInput, RespondInput } from "./write.ts";

const dayWords = (date: Date, locale: Locale) => date.toLocaleDateString(localeTag(locale), { month: "short", day: "numeric", weekday: "short" });
const timeWords = (date: Date, locale: Locale) => date.toLocaleTimeString(localeTag(locale), { hour: "2-digit", minute: "2-digit", hour12: false });
const dateOf = (day: string) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d); };

/** The day an event starts on: "Wed, Jan 20". */
export const startDay = (when: CalendarWhen, locale: Locale) => dayWords("date" in when ? dateOf(when.date) : new Date(when.start), locale);
export function format(when: CalendarWhen, locale: Locale): string {
  if ("date" in when) return when.endDate === when.date ? startDay(when, locale) : `${startDay(when, locale)} – ${dayWords(dateOf(when.endDate), locale)}`;
  const start = new Date(when.start), end = new Date(when.end);
  return start.toDateString() === end.toDateString() ? `${dayWords(start, locale)} ${timeWords(start, locale)}–${timeWords(end, locale)}`
    : `${dayWords(start, locale)} ${timeWords(start, locale)} – ${dayWords(end, locale)} ${timeWords(end, locale)}`;
}

/** Days in a row are said as one: "Mar 15 – Mar 21, Apr 5". */
function daysWords(days: readonly string[], locale: Locale, comma: string): string {
  const runs: string[][] = [];
  for (const day of [...new Set(days)].sort()) {
    const run = runs.at(-1);
    if (run && daysFrom(run.at(-1)!, day) === 1) run.push(day);
    else runs.push([day]);
  }
  const say = (day: string) => dateOf(day).toLocaleDateString(localeTag(locale), { month: "short", day: "numeric" });
  return runs.map((run) => (run.length > 1 ? `${say(run[0])}–${say(run.at(-1)!)}` : say(run[0]))).join(comma);
}

const WEEKDAY: Record<Locale, (day: Weekday) => string> = {
  zh: (day) => "一二三四五六日"[WEEKDAYS.indexOf(day)],
  en: (day) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][WEEKDAYS.indexOf(day)],
};
/** How often: "every Mon, Wed and Fri", "every 2 weeks on Thu". */
const often: Record<Locale, (repeat: Repeat) => string> = {
  zh: ({ every, on, interval = 1 }) => {
    if (every !== "week") return { day: "每天", weekday: "工作日每天", month: "每月", year: "每年" }[every];
    const days = on?.map(WEEKDAY.zh).join("、") ?? "";
    return interval > 1 ? `每 ${interval} 周${days && `的周${days}`}` : `每周${days}`;
  },
  en: ({ every, on, interval = 1 }) => {
    if (every !== "week") return { day: "daily", weekday: "every weekday", month: "monthly", year: "yearly" }[every];
    const names = on?.map(WEEKDAY.en) ?? [], days = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    return interval > 1 ? `every ${interval} weeks${days ? ` on ${days}` : ""}` : days ? `every ${days}` : "weekly";
  },
};
/** How it goes on, after when it is first. Nobody says when a birthday ends; of anything else it is said that they
 * did not, since it then goes on for good. */
const goesOn: Record<Locale, (repeat: Repeat) => string> = {
  zh: (repeat) => `，${often.zh(repeat)}重复${repeat.until ? `到 ${repeat.until}` : repeat.every === "year" ? "" : "，没说到哪天为止"}${repeat.skip?.length ? `，跳过 ${daysWords(repeat.skip, "zh", "、")}` : ""}`,
  en: (repeat) => `, repeating ${often.en(repeat)}${repeat.until ? ` until ${repeat.until}` : repeat.every === "year" ? "" : ", no last day given"}${repeat.skip?.length ? `, except ${daysWords(repeat.skip, "en", ", ")}` : ""}`,
};

/** A change Zirma proposes to an event of its own calendar. `at`: when it is now. `onwards`: that time and every later
 * one; then `days` is the day of the week it moves from and to, and `clock` whether its hours are others. */
export interface ChangeWords { title: string; at: CalendarWhen; onwards: boolean; changes: EditInput["changes"]; days?: { from: Weekday; to: Weekday }; clock?: boolean }
/** The user's events a new or moved one runs into; for one that repeats, the first time it does, and how many times
 * in all up to the last day that is looked at. */
export interface Clash { events: Array<{ title: string; time: string }>; day?: CalendarWhen; times: number; until: string }

/** The new time of an event from one time on: the day of the week and the hours, each only when it changes. */
function newTimes({ changes: { when }, onwards, days, clock }: ChangeWords, locale: Locale, moves: (from: string, to: string) => string, hours: (time: string) => string): string[] {
  if (!when) return [];
  if (!onwards || "date" in when || (!days && !clock)) return [format(when, locale)];
  const [start, end] = [new Date(when.start), new Date(when.end)];
  return [...(days ? [moves(WEEKDAY[locale](days.from), WEEKDAY[locale](days.to))] : []), ...(clock ? [hours(`${timeWords(start, locale)}–${timeWords(end, locale)}`)] : [])];
}

export const SAY: Record<Locale, {
  add(input: AddInput): string; move(input: MoveInput): string; respond(input: RespondInput): string; delete(input: DeleteInput): string; edit(input: EditInput): string;
  change(words: ChangeWords): string; remove(words: Pick<ChangeWords, "title" | "at" | "onwards">): string;
  /** The line a proposal's summary gets when the user moved one of its events by hand; `lead` is how it starts, so a
   * newer move of the same event replaces it. */
  movedLead(title: string): string; moved(title: string, when: CalendarWhen, repeat?: Repeat): string;
  /** Appended to a step that adds or moves an event over others the user has then. */
  clash(clash: Clash): string;
  /** Instead of that, when the user's Google Calendar could not be asked. */
  unchecked: string;
  noPermission: string;
  /** The same for what Zirma proposed. */
  noAiPermission: string;
}> = {
  zh: {
    movedLead: (title) => `↪ 你把「${title}」`,
    moved: (title, when, repeat) => `↪ 你把「${title}」改到了 ${format(when, "zh")}${repeat ? `，${often.zh(repeat)}` : ""}`,
    noPermission: "没有改这个日历的权限：在设置里打开「日历：加和改」",
    noAiPermission: "没有改这个日历的权限：在设置里打开「让 Zirma 看和改」",
    add: (input) => `在「${input.calendar}」加「${input.title}」：${format(input.when, "zh")}${input.location ? `，在 ${input.location}` : ""}${input.repeat ? goesOn.zh(input.repeat) : ""}`,
    unchecked: "（没能看 Google 日历，不知道有没有重叠）",
    clash: ({ events, day, times, until }) => `（${day ? startDay(day, "zh") : ""}和${events.map((event) => `「${event.title}」${event.time}`).join("、")}重叠${times > 1 ? `，到 ${until} 共 ${times} 次` : ""}）`,
    move: (input) => `把「${input.title}」改到 ${format(input.when, "zh")}${input.notify ? `（会通知 ${input.attendees - 1} 位参会者）` : ""}`,
    respond: (input) => `${{ accepted: "接受", declined: "拒绝", tentative: "暂定" }[input.response]}「${input.title}」（${input.at}）的邀请`,
    delete: (input) => `删除「${input.title}」（${input.at}）${input.notify ? `（会通知 ${input.attendees - 1} 位参会者）` : ""}`,
    edit: (input) => `改「${input.title}」${input.changes.title ? ` →「${input.changes.title}」` : ""}${input.changes.when ? `：${format(input.changes.when, "zh")}` : ""}${input.notify ? `（会通知 ${input.attendees - 1} 位参会者）` : ""}`,
    change: (words) => `改「${words.title}」${words.onwards ? `，${startDay(words.at, "zh")}起每次都改` : `（${format(words.at, "zh")}）`}：${[
      ...(words.changes.title !== undefined ? [`改叫「${words.changes.title}」`] : []),
      ...newTimes(words, "zh", (from, to) => `周${from}换到周${to}`, (time) => `时间 ${time}`),
      ...(words.changes.location !== undefined ? [words.changes.location ? `地点 ${words.changes.location}` : "去掉地点"] : []),
      ...(words.changes.notes !== undefined ? [words.changes.notes ? "换掉说明" : "去掉说明"] : []),
    ].join("，")}`,
    remove: ({ title, at, onwards }) => (onwards ? `删除「${title}」，${startDay(at, "zh")}起每次都删` : `删除「${title}」（${format(at, "zh")}）`),
  },
  en: {
    movedLead: (title) => `↪ You moved “${title}”`,
    moved: (title, when, repeat) => `↪ You moved “${title}” to ${format(when, "en")}${repeat ? `, ${often.en(repeat)}` : ""}`,
    noPermission: "No permission to change this calendar: turn on “Calendar: add and change” in Settings",
    noAiPermission: "Zirma may not change this calendar: turn on “Let Zirma see and change it” in Settings",
    add: (input) => `Add “${input.title}” to ${input.calendar}: ${format(input.when, "en")}${input.location ? ` at ${input.location}` : ""}${input.repeat ? goesOn.en(input.repeat) : ""}`,
    unchecked: " (Google Calendar could not be read, so overlaps were not checked)",
    clash: ({ events, day, times, until }) => ` (overlaps ${events.map((event) => `“${event.title}” ${event.time}`).join(", ")}${day ? ` on ${startDay(day, "en")}` : ""}${times > 1 ? `, ${times} times up to ${until}` : ""})`,
    move: (input) => `Move “${input.title}” to ${format(input.when, "en")}${input.notify ? ` (tells ${input.attendees - 1} other ${input.attendees - 1 === 1 ? "guest" : "guests"})` : ""}`,
    respond: (input) => `${{ accepted: "Accept", declined: "Decline", tentative: "Maybe:" }[input.response]} “${input.title}” (${input.at})`,
    delete: (input) => `Delete “${input.title}” (${input.at})${input.notify ? ` (tells ${input.attendees - 1} other ${input.attendees - 1 === 1 ? "guest" : "guests"})` : ""}`,
    edit: (input) => `Change “${input.title}”${input.changes.title ? ` → “${input.changes.title}”` : ""}${input.changes.when ? `: ${format(input.changes.when, "en")}` : ""}${input.notify ? ` (tells ${input.attendees - 1} other ${input.attendees - 1 === 1 ? "guest" : "guests"})` : ""}`,
    change: (words) => `Change “${words.title}”${words.onwards ? `, every time from ${startDay(words.at, "en")} on` : ` (${format(words.at, "en")})`}: ${[
      ...(words.changes.title !== undefined ? [`call it “${words.changes.title}”`] : []),
      ...newTimes(words, "en", (from, to) => `${from} moves to ${to}`, (time) => `at ${time}`),
      ...(words.changes.location !== undefined ? [words.changes.location ? `place ${words.changes.location}` : "no place"] : []),
      ...(words.changes.notes !== undefined ? [words.changes.notes ? "a new description" : "no description"] : []),
    ].join(", ")}`,
    remove: ({ title, at, onwards }) => (onwards ? `Delete “${title}”, every time from ${startDay(at, "en")} on` : `Delete “${title}” (${format(at, "en")})`),
  },
};
