/** Google's server for an AI over the same made-up Google the pages read, so what the two say of an event can be compared.
 * It answers in its own shapes (no version of an event, the video call under another name) and takes no id for a new
 * event, as the real one (tried 2027-01-01, docs/design/google-mcp.md §2.1). */
import { splitAnswer } from "@zirma/core";
import { ServiceAsks, ServiceError, type GoogleAiService, type GoogleAiSession, type GoogleService, type World } from "@zirma/module-kit";
import { calendarModule } from "../src/index.ts";

type Item = Record<string, unknown> & { id?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } };
export interface AiGoogle extends GoogleAiService {
  /** Every call, in order. */
  calls: Array<{ account: string; tool: string; params: Record<string, unknown> }>;
  /** The calls that change something. */
  changes(): Array<{ tool: string; params: Record<string, unknown> }>;
}
const READS = ["list_calendars", "list_events", "get_event"];
const ofDay = (time: Item["start"]) => Date.parse(time?.dateTime ?? `${time?.date}T00:00:00`);

/** `capabilities`: what the user let Zirma's AI do in each account; what the account does, if left out. `answers`: what is
 * said to the changes, in turn; the change as made when there is none left. `now`: an event as Google has it by the time
 * one is asked for. `asks`: what Google asks before every change. `lost`: how many new events it makes without the answer
 * arriving. What it made is in its calendar from then on, when it was made with it, as in the real one. */
export function aiOver(google: GoogleService, options: {
  capabilities?: readonly string[]; broken?: boolean; answers?: Array<Error | Record<string, unknown>>; now?: Record<string, Item>; asks?: string; lost?: number; down?: Error;
} = {}): AiGoogle {
  const calls: AiGoogle["calls"] = [];
  const answers = [...(options.answers ?? [])];
  let made = 0, lost = options.lost ?? 0;
  const added: Array<{ calendarId: string; event: Item }> = [];
  return {
    calls,
    changes: () => calls.filter((call) => !READS.includes(call.tool)).map(({ tool, params }) => ({ tool, params })),
    accounts: () => google.accounts().map(({ email, capabilities }) => ({ email, capabilities: options.capabilities ?? capabilities, broken: !!options.broken })),
    async open(email, _server, work) {
      if (options.down) throw options.down;
      const session = await google.session(email);
      const items = async (calendarId: string) => {
        const listed = ((await session.get(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`)).items as Item[] | undefined) ?? [];
        return [...listed, ...added.filter((one) => one.calendarId === calendarId).map((one) => one.event)].map((item) => {
          const { etag: _etag, hangoutLink, ...event } = { ...item, ...options.now?.[item.id ?? ""] } as Item & { etag?: string; hangoutLink?: string };
          return { ...event, ...(hangoutLink ? { conferenceUrl: hangoutLink } : {}) } as Item;
        });
      };
      const call: GoogleAiSession["call"] = async (tool, params, outbound) => {
        calls.push({ account: email, tool, params });
        const calendarId = (params.calendarId as string | undefined) ?? email;
        if (tool === "list_calendars") {
          const { items: list } = await session.get("https://www.googleapis.com/calendar/v3/users/me/calendarList");
          return { calendars: (list as Array<{ id: string; summary: string }>).map(({ id, summary }) => ({ id, summary, timeZone: "America/Los_Angeles" })) };
        }
        if (tool === "list_events") {
          const from = Date.parse(params.startTime as string), to = Date.parse(params.endTime as string);
          return { events: (await items(calendarId)).filter((item) => ofDay(item.start) < to && ofDay(item.end ?? item.start) >= from) };
        }
        if (tool === "get_event") {
          const event = (await items(calendarId)).find((item) => item.id === params.eventId);
          if (!event && !options.now) throw new ServiceError("unavailable", "Event not found", 400);
          return event ?? {};
        }
        if (options.asks && outbound?.answer !== "ALLOW_ONCE") throw new ServiceAsks({ message: options.asks, choices: [{ value: "ALLOW_ONCE" }, { value: "DENY_ONCE", refuses: true }] });
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        if (answer) return answer;
        const event = (await items(calendarId)).find((item) => item.id === params.eventId);
        const time = (value: unknown) => (params.allDay ? { date: String(value).slice(0, 10) } : { dateTime: new Date(String(value)).toISOString() });
        const result: Item = {
          id: event?.id ?? `google${++made}`, htmlLink: "https://calendar.google.com/e", organizer: { self: true }, ...event, ...(params.summary ? { summary: params.summary } : {}),
          ...(params.startTime ? { start: time(params.startTime), end: time(params.endTime) } : {}),
        };
        if (tool !== "create_event") return result;
        // A list has the times of one that repeats, each with an id of its own.
        added.push({ calendarId, event: { ...result, created: new Date().toISOString(), ...(params.recurrenceData ? { id: `${result.id}_1`, recurringEventId: result.id } : {}) } });
        if (lost-- > 0) throw new ServiceError("unavailable", "timed out");
        return result;
      };
      return work({ call });
    },
  };
}

/** What `calendar_list` tells a run of those days. */
export async function listed(world: World, googleAi: AiGoogle | null, from?: string, to?: string): Promise<{ text: string; sources: unknown }> {
  const tool = calendarModule.tools.find((candidate) => candidate.name === "calendar_list")!;
  return splitAnswer(await tool.execute(world, { from, to } as never, { services: googleAi ? { googleAi } : {} }));
}
