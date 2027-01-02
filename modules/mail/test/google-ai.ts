/** Google's server for an AI over the same made-up Gmail the pages read, answering in its own shapes: threads of messages
 * with plain addresses, the names beside them (its tool list, 2027-01-01, docs/design/google-mcp.md §2.1). */
import { splitAnswer } from "@zirma/core";
import { Refused, ServiceAsks, ServiceError, type GoogleAiService, type GoogleAiSession, type GoogleService, type World } from "@zirma/module-kit";
import { mailModule, mapMessage, type GmailMessage } from "../src/index.ts";

export interface AiGmail extends GoogleAiService {
  /** Every call, in order. */
  calls: Array<{ account: string; tool: string; params: Record<string, unknown> }>;
  /** What was sent. */
  sent(): Array<Record<string, unknown>>;
}

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
function asServer(raw: GmailMessage) {
  const row = mapMessage(raw)!;
  return {
    id: row.id, threadId: row.threadId, sender: row.fromEmail, toRecipients: row.to.split(",").map((one) => one.trim()), subject: row.subject, snippet: row.snippet,
    date: new Date(row.receivedAt).toISOString(), labelIds: raw.labelIds ?? [], addressDisplayNames: row.from === row.fromEmail ? [] : [{ emailAddress: row.fromEmail, displayName: row.from }],
  };
}

/** `capabilities`: what the user let Zirma's AI do in each account; what the account does, if left out. `answers`: what is
 * said to each email, in turn; sent when there is none left. `asks`: what Google asks before each. */
export function aiOver(google: GoogleService, options: { capabilities?: readonly string[]; answers?: Array<Error | Record<string, unknown>>; asks?: string; down?: Error } = {}): AiGmail {
  const calls: AiGmail["calls"] = [], answers = [...(options.answers ?? [])];
  return {
    calls,
    sent: () => calls.filter((call) => call.tool === "send_message").map((call) => call.params),
    accounts: () => google.accounts().map(({ email, capabilities }) => ({ email, capabilities: options.capabilities ?? capabilities, broken: false })),
    async open(email, server, work) {
      if (server !== "gmail") throw new Error(`The mail asked the ${server} server`);
      if (options.down) throw options.down;
      const session = await google.session(email);
      const get = (id: string) => session.get(`${API}/messages/${encodeURIComponent(id)}?format=full`) as Promise<GmailMessage>;
      const call: GoogleAiSession["call"] = async (tool, params, outbound) => {
        calls.push({ account: email, tool, params });
        if (tool === "search_threads") {
          const q = String(params.query), from = /from:\(([^)]*)\)/.exec(q)?.[1]?.toLowerCase(), words = q.replace(/\S+:(\([^)]*\)|\S+)/g, "").trim().toLowerCase();
          const ids = ((await session.get(`${API}/messages?maxResults=100&q=${encodeURIComponent(q.includes("in:inbox") ? "in:inbox" : q)}`)).messages as Array<{ id: string }> | undefined) ?? [];
          const all = (await Promise.all(ids.map(({ id }) => get(id)))).filter((raw) => raw?.id).map((raw) => ({ raw, one: asServer(raw) }));
          const found = all.filter(({ raw, one }) => (!q.includes("in:inbox") || one.labelIds.includes("INBOX")) && (!q.includes("category:primary") || mapMessage(raw)!.category === "primary")
            && (!q.includes("is:unread") || one.labelIds.includes("UNREAD")) && (!from || `${mapMessage(raw)!.from} ${one.sender}`.toLowerCase().includes(from))
            && (!words || `${one.subject} ${one.snippet} ${mapMessage(raw)!.body}`.toLowerCase().includes(words)));
          return found.length ? { threads: found.map(({ one }) => ({ id: one.threadId, messageCount: 1, messages: [one] })) } : {};
        }
        if (tool === "get_message") {
          const raw = await get(String(params.messageId)).catch(() => undefined);
          if (!raw?.id) throw new ServiceError("unavailable", "Requested entity was not found.", 404);
          const row = mapMessage(raw)!;
          return { ...asServer(raw), plaintextBody: row.body, attachments: row.attachments.map((filename) => ({ filename })) };
        }
        if (tool !== "send_message") throw new Error(`No tool ${tool}`);
        if (options.asks && outbound?.answer !== "ALLOW_ONCE") { calls.pop(); throw new ServiceAsks({ message: options.asks, choices: [{ value: "ALLOW_ONCE" }, { value: "DENY_ONCE", refuses: true }] }); }
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return answer ?? { id: "s1", threadId: params.replyThreadId ?? "t-new" };
      };
      return work({ call });
    },
  };
}

/** One of the mail's tools, called as a run calls it: the words the model reads (a refusal's too), and what it says it
 * read of the user's things. */
export async function asked(w: World, googleAi: GoogleAiService | null, name: string, params: Record<string, unknown> = {}) {
  const tool = mailModule.tools.find((candidate) => candidate.name === name)!;
  try {
    return splitAnswer(await tool.execute(w, params as never, { services: googleAi ? { googleAi } : {} }));
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { text: error.message, sources: null };
  }
}
