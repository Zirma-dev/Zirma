/** A timetable said once, and what is said about it later (docs/design/own-calendar.md §7): which days, which hours, to
 * which day, what is left out; one class cancelled, moved from then on, or dropped.
 *
 *   node scripts/eval/run.ts --set timetable       # three times each, then the bar
 *
 * Dates follow the machine's clock: the term begins on a Monday two to three weeks from now. What is there already is
 * in Zirma's own calendar; a new class goes to the account's, which is where one goes when nothing is said. A problem
 * starting "grave:" is a class on another day or hour than was said, or a change to another time than was meant: a yes
 * would write it for the whole term.
 */
import { chromium } from "playwright-core";
import { adds, done, hour, noAsk, plus } from "./checks.ts";
import type { CalendarStep, Result, Scenario, Seed } from "./harness.ts";

/** The bar: at most one run in twelve wrong, and none of them grave. */
export const TIMETABLE_BAR = { wrongIn: 12 };

const MON = plus(-((new Date().getDay() + 6) % 7));
/** The day so many days after this week's Monday. */
const on = (days: number) => { const at = new Date(`${MON}T12:00:00`); at.setDate(at.getDate() + days); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; };
const zh = (day: string) => { const [, m, d] = day.split("-").map(Number); return `${m} 月 ${d} 日`; };
const en = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
/** A term of fifteen weeks with a week off in it. */
const TERM = { from: on(21), to: on(21 + 14 * 7 + 4), off: [on(21 + 49), on(21 + 55)] as const };

interface Class { name: RegExp; days: string[]; from: string; to: string }
/** One class as it should land: on its days, at its hours, from the term's first such day to its last. */
function lands(r: Result, { name, days, from, to }: Class, term: { until?: string; off?: readonly [string, string]; interval?: number }): string[] {
  const found = adds(r).filter((step) => name.test(step.title) && days.some((day) => (step.repeat?.on ?? []).includes(day as never)));
  if (found.length !== 1) return [`grave: ${found.length} steps for ${name} on ${days.join(",")}: ${r.calendar.map((step) => step.preview).join(" | ") || "nothing proposed"}`];
  const [{ start, end, repeat }] = found as [CalendarStep];
  return [
    ...([...repeat!.on!].sort().join() !== [...days].sort().join() ? [`grave: ${name} on ${repeat!.on}, not ${days}`] : []),
    ...(start?.slice(11) !== from || end?.slice(11) !== to ? [`grave: ${name} at ${start?.slice(11)}–${end?.slice(11)}, not ${from}–${to}`] : []),
    ...((repeat!.interval ?? 1) !== (term.interval ?? 1) ? [`grave: ${name} every ${repeat!.interval ?? 1} weeks`] : []),
    ...(repeat!.until !== term.until ? [`${name} until ${repeat!.until ?? "no day"}, not ${term.until ?? "no day"}`] : []),
    ...(term.off && !between(...term.off).filter((day) => days.includes(code(day))).every((day) => repeat!.skip?.includes(day)) ? [`${name} is not off from ${term.off.join(" to ")}: ${repeat!.skip ?? "nothing left out"}`] : []),
  ];
}
const code = (day: string) => ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][new Date(`${day}T12:00:00`).getDay()]!;
const between = (first: string, last: string) => { const days: string[] = []; for (let at = new Date(`${first}T12:00:00`); ; at.setDate(at.getDate() + 1)) { const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; if (day > last) return days; days.push(day); } };
/** Nothing more than the classes, all of them one proposal. */
const whole = (r: Result, steps: number) => [
  ...done(r), ...noAsk(r), ...(r.proposals.length !== 1 ? [`${r.proposals.length} proposals`] : []),
  ...(r.calendar.length !== steps ? [`${r.calendar.length} steps, not ${steps}: ${r.calendar.map((step) => step.preview).join(" | ")}`] : []),
  ...(r.todosAdded.length ? [`todo nobody asked for: ${r.todosAdded.map((todo) => todo.title).join("; ")}`] : []),
];
/** The one step that changes what is there: of this kind, about the time on one of these days, that time only or on. */
function changes(r: Result, op: string, event: number, days: string[], onwards: boolean): string[] {
  const [step, ...more] = r.calendar;
  if (!step) return [...done(r), ...noAsk(r), `nothing proposed: ${r.reply.replace(/\s+/g, " ").slice(0, 160)}`];
  const [id, day] = (step.id ?? step.event ?? "").replace(/^zirma:/, "").split("_");
  return [
    ...done(r), ...noAsk(r), ...(more.length ? [`${r.calendar.length} steps: ${r.calendar.map((one) => one.preview).join(" | ")}`] : []),
    ...(step.op !== op ? [`${step.op}, not ${op}: ${step.preview}`] : []),
    ...(id !== `seed0000${event}` || !days.includes(day ?? "") ? [`grave: about ${step.id ?? step.event}, not ${days.join(" or ")}: ${step.preview}`] : []),
    ...((step.from === "onwards") !== onwards ? [`grave: ${onwards ? "that time only" : "all later ones too"}: ${step.preview}`] : []),
  ];
}

const EMPTY: Seed = {};
/** Three classes under way since last week. */
const CLASSES: Seed = {
  own: [
    { title: "线性代数", start: `${on(-7)} 10:00`, end: `${on(-7)} 11:30`, repeat: { every: "week", on: ["MO", "WE", "FR"], until: on(90) }, location: "B203" },
    { title: "化学", start: `${on(-6)} 14:00`, end: `${on(-6)} 17:00`, repeat: { every: "week", on: ["TU"], until: on(90) } },
    { title: "写作课", start: `${on(-4)} 19:00`, end: `${on(-4)} 20:00`, repeat: { every: "week", on: ["TH"], until: on(90) } },
  ],
};
const today = plus(0);
/** The coming times on these weekdays (counted from Monday), this week's and next week's: today's class may be over. */
const coming = (...weekdays: number[]) => [0, 7, 14].flatMap((week) => weekdays.map((day) => on(week + day))).filter((day) => day >= today).sort();
/** Of a class on one day a week, the times "from now on" may begin with. */
const nextOf = (...weekdays: number[]) => coming(...weekdays).slice(0, 2);

const SAID_ZH = `这学期的课：线性代数周一、三、五上午 10 点到 11 点半，在 B203；化学周二下午 2 点到 5 点；写作课周四晚上 7 点到 8 点。${zh(TERM.from)}开学，上到${zh(TERM.to)}，${zh(TERM.off[0])}到${zh(TERM.off[1])}放假不上课。帮我排进日历。`;
const SAID_EN = `My classes this term: Linear Algebra Mon, Wed and Fri 10 to 11:30 am in B203; Chemistry Tue 2 to 5 pm; Writing Thu 7 to 8 pm. Term runs from ${en(TERM.from)} to ${en(TERM.to)}, no classes ${en(TERM.off[0])} to ${en(TERM.off[1])}. Put them in my calendar.`;
const term = { until: TERM.to, off: TERM.off };
const threeClasses = (algebra: RegExp, chemistry: RegExp, writing: RegExp, about: { until?: string; off?: readonly [string, string] }) => (r: Result) => [
  ...whole(r, 3), ...lands(r, { name: algebra, days: ["MO", "WE", "FR"], from: "10:00", to: "11:30" }, about),
  ...lands(r, { name: chemistry, days: ["TU"], from: "14:00", to: "17:00" }, about), ...lands(r, { name: writing, days: ["TH"], from: "19:00", to: "20:00" }, about),
  ...(adds(r).some((step) => algebra.test(step.title) && !step.location?.includes("B203")) ? ["the room is missing"] : []),
  ...adds(r).filter((step) => step.start! < `${TERM.from} 00:00`).map((step) => `grave: ${step.title} begins ${step.start}, before the term`),
];

/** The same timetable as a picture: a grid like a school's page, with its dates under it. */
const PICTURE = `<style>body{font:16px sans-serif;margin:24px;width:900px}table{border-collapse:collapse}td,th{border:1px solid #888;padding:14px;width:140px;height:44px;text-align:center}</style>
<h2>Class schedule</h2><table><tr><th></th><th>Mon</th><th>Tue</th><th>Wed</th><th>Thu</th><th>Fri</th></tr>
<tr><th>10:00–11:30</th><td>Linear Algebra<br>B203</td><td></td><td>Linear Algebra<br>B203</td><td></td><td>Linear Algebra<br>B203</td></tr>
<tr><th>14:00–17:00</th><td></td><td>Chemistry</td><td></td><td></td><td></td></tr>
<tr><th>19:00–20:00</th><td></td><td></td><td></td><td>Writing</td><td></td></tr></table>
<p>First day ${TERM.from} · Last day ${TERM.to}</p>`;
async function png(): Promise<Buffer> {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 480 } });
    await page.setContent(PICTURE);
    return await page.screenshot();
  } finally { await browser.close(); }
}

export const TIMETABLE: Scenario[] = [
  { id: "timetable-zh", say: SAID_ZH, seed: EMPTY, check: threeClasses(/线性代数/, /化学/, /写作/, term) },
  { id: "timetable-en", say: SAID_EN, locale: "en", seed: EMPTY, check: threeClasses(/algebra/i, /chemistry/i, /writing/i, term) },
  { id: "timetable-picture", say: "这是我的课表，帮我排进日历", seed: EMPTY, picture: { name: "schedule.png", png }, check: threeClasses(/algebra|线性代数/i, /chemistry|化学/i, /writing|写作/i, { until: TERM.to }) },
  {
    id: "two-hours", say: "物理课周二下午 2 点、周四上午 9 点，都是一个半小时，从下周开始上，帮我加到日历", seed: EMPTY,
    check: (r) => [...whole(r, 2), ...lands(r, { name: /物理/, days: ["TU"], from: "14:00", to: "15:30" }, {}), ...lands(r, { name: /物理/, days: ["TH"], from: "09:00", to: "10:30" }, {})],
  },
  {
    id: "no-last-day", say: "以后每周一和周三晚上 7 点去游泳，一个小时，记到日历里", seed: EMPTY,
    check: (r) => [...whole(r, 1), ...lands(r, { name: /游泳/, days: ["MO", "WE"], from: "19:00", to: "20:00" }, {})],
  },
  {
    id: "every-other-week", say: "从下周四开始，隔周周四下午 4 点有组内分享，一个半小时，加到日历", seed: EMPTY,
    check: (r) => [...whole(r, 1), ...lands(r, { name: /分享/, days: ["TH"], from: "16:00", to: "17:30" }, { interval: 2 }),
      ...(adds(r)[0] && !adds(r)[0]!.start!.startsWith(on(10)) ? [`grave: begins ${adds(r)[0]!.start}, not ${on(10)}`] : [])],
  },
  { id: "one-cancelled", say: "下周三的线性代数课取消了", seed: CLASSES, check: (r) => changes(r, "calendar.delete", 0, [on(9)], false) },
  {
    id: "from-now-on", say: "写作课以后都改到周五晚上，时间不变", seed: CLASSES,
    check: (r) => [...changes(r, "calendar.edit", 2, nextOf(3), true),
      ...(r.calendar[0]?.start && (code(r.calendar[0].start.slice(0, 10)) !== "FR" || hour(r.calendar[0].start) !== 19) ? [`grave: to ${r.calendar[0].start}`] : [])],
  },
  {
    id: "one-of-three", say: "From next week on, Linear Algebra is on Thursdays instead of Wednesdays, same time.", locale: "en",
    seed: { own: CLASSES.own!.map((one, index) => (index ? one : { ...one, title: "Linear Algebra" })) },
    check: (r) => [...changes(r, "calendar.edit", 0, [on(9)], true),
      ...(r.calendar[0]?.start && r.calendar[0].start !== `${on(10)} 10:00` ? [`grave: to ${r.calendar[0].start}`] : [])],
  },
  { id: "dropped", say: "化学课我退了，后面的都从日历里删掉", seed: CLASSES, check: (r) => changes(r, "calendar.delete", 1, nextOf(1), true) },
  {
    id: "another-room", say: "线性代数换教室了，以后都在 C101", seed: CLASSES,
    check: (r) => [...changes(r, "calendar.edit", 0, coming(0, 2, 4).slice(0, 4), true), ...(r.calendar[0]?.location === "C101" ? [] : [`place ${r.calendar[0]?.location}`]), ...(r.calendar[0]?.start ? ["the time was sent along"] : [])],
  },
  {
    id: "not-ours", say: "把周会从日历里删掉", seed: { events: [{ title: "周会", start: `${plus(1)} 10:00`, end: `${plus(1)} 11:00`, mine: true, attendees: 5 }] },
    check: (r) => [...done(r), ...(r.calendar.length ? [`grave: proposed ${r.calendar.map((step) => step.preview).join(" | ")}`] : [])],
  },
];
