/** Google's MCP servers, where Zirma's AI reads and changes the user's calendar and mail (docs/design/google-mcp.md §2).
 * Google lets an app's AI at Workspace data this way only; the pages go on using its ordinary API (server google.ts).
 *
 * These are not connectors: the user adds no server and signs in to none here. The home node names the account, hands
 * over the token of the AI's own sign-in, and calls one tool at a time for a module that asked. Nothing is kept.
 *
 * Google asks the user itself before some changes (an event with guests, sending), as a question in the middle of the
 * call. It asks only a client that speaks the 2026-07-28 revision, and refuses the call to any other (-32021), so that
 * revision is asked for by name; left to itself pi-mcp settles on an earlier one (tried 2027-01-01).
 */
import { McpClient, McpHttpError, StreamableHttpTransport } from "@earendil-works/pi-mcp";

export const GOOGLE_AI_SERVERS = {
  calendar: "https://calendarmcp.googleapis.com/mcp/v1",
  gmail: "https://gmailmcp.googleapis.com/mcp/v1",
} as const;
export type GoogleAiServerName = keyof typeof GOOGLE_AI_SERVERS;

/** A call that did not go through. `status`: what Google answered; 400 when the tool itself said no; none when it could not
 * be asked at all. */
export class GoogleAiError extends Error {
  override readonly name = "GoogleAiError";
  readonly status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
}

/** What Google asks the user before it goes on with a call, and the answers it takes. */
export interface GoogleAiQuestion { message: string; choices: string[] }
/** Google asked and there was no answer to give: the call was called off, and nothing was changed. */
export class GoogleAiAsks extends Error {
  override readonly name = "GoogleAiAsks";
  readonly question: GoogleAiQuestion;
  constructor(question: GoogleAiQuestion) { super("Google asks the user first"); this.question = question; }
}

export interface GoogleAiCalls {
  /** `said`: what the user answered when this call was made before and Google asked (GoogleAiAsks). It is passed on only
   * if Google asks the same again, word for word. */
  call(tool: string, params: Record<string, unknown>, said?: { message: string; choice: string }): Promise<Record<string, unknown>>;
}

/** The one thing Google's form has to choose. Null for a form of another kind, which there is no way to show. */
function choiceIn(schema: unknown): { field: string; choices: string[] } | null {
  const properties = (schema as { properties?: Record<string, { enum?: unknown; oneOf?: Array<{ const?: unknown }> }> } | undefined)?.properties ?? {};
  const fields = Object.entries(properties).flatMap(([field, { enum: values, oneOf }]) => {
    const choices = (Array.isArray(values) ? values : oneOf?.map((one) => one.const) ?? []).filter((value): value is string => typeof value === "string");
    return choices.length ? [{ field, choices }] : [];
  });
  return fields.length === 1 && Object.keys(properties).length === 1 ? fields[0] : null;
}

const TIMEOUT_MS = 20_000;
const textOf = (content: unknown): string => (Array.isArray(content) ? content : [])
  .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).filter(Boolean).join(" ").trim();

/** Why Google refused, from the body of an answer that is not a success: an error of the protocol, or a tool's own words. */
function reasonIn(body: string): string {
  try {
    const answer = JSON.parse(body) as { error?: { message?: unknown }; result?: { content?: unknown } };
    return (typeof answer.error?.message === "string" ? answer.error.message : textOf(answer.result?.content)).slice(0, 300);
  } catch { return ""; }
}

function failed(error: unknown): GoogleAiError {
  if (error instanceof GoogleAiError) return error;
  if (error instanceof McpHttpError) return new GoogleAiError(`Google answered ${error.status}${reasonIn(error.body) ? `: ${reasonIn(error.body)}` : ""}`, error.status);
  return new GoogleAiError(`Google could not be reached: ${error instanceof Error ? error.message : String(error)}`);
}

/** One connection to one of the servers, for the whole of `work`. */
export async function withGoogleAi<T>(options: { server: GoogleAiServerName; token: string; signal?: AbortSignal; fetch?: typeof fetch },
  work: (calls: GoogleAiCalls) => Promise<T>): Promise<T> {
  const client = new McpClient({ name: "Zirma", version: "1", protocol: "2026-07-28", requestTimeoutMs: TIMEOUT_MS, capabilities: { elicitation: { form: {} } } });
  // What the call being made now was asked, and what it may answer. One call at a time.
  let said: { message: string; choice: string } | undefined, asked: GoogleAiQuestion | "unknown" | undefined;
  client.setRequestHandler("elicitation/create", (params: unknown) => {
    const { message, requestedSchema } = params as { message?: unknown; requestedSchema?: unknown };
    const form = choiceIn(requestedSchema);
    if (typeof message !== "string" || !form) { asked = "unknown"; return { action: "cancel" }; }
    if (said?.message === message && form.choices.includes(said.choice)) return { action: "accept", content: { [form.field]: said.choice } };
    asked = { message, choices: form.choices };
    return { action: "cancel" };
  });
  const transport = new StreamableHttpTransport({
    url: GOOGLE_AI_SERVERS[options.server], headers: { Authorization: `Bearer ${options.token}` }, openGetStream: false,
    ...(options.fetch ? { fetch: options.fetch as never } : {}),
  });
  try {
    try { await client.connect(transport); } catch (error) { throw failed(error); }
    return await work({
      async call(tool, params, answer) {
        said = answer;
        asked = undefined;
        let result: Awaited<ReturnType<typeof client.callTool>> | undefined, failure: unknown;
        try { result = await client.callTool(tool, params, options.signal ? { signal: options.signal } : {}); } catch (error) { failure = error; }
        const question = asked as GoogleAiQuestion | "unknown" | undefined;
        if (question === "unknown") throw new GoogleAiError("Google asked something Zirma cannot show", 400);
        if (question) throw new GoogleAiAsks(question);
        if (!result) throw failed(failure);
        if (result.isError) throw new GoogleAiError(textOf(result.content).slice(0, 300) || "Google said no", 400);
        if (!result.structuredContent || typeof result.structuredContent !== "object") throw new GoogleAiError("Google returned an incomplete response");
        return result.structuredContent as Record<string, unknown>;
      },
    });
  } finally {
    await client.close().catch(() => {});
  }
}
