/** Google for the modules (calendar, mail): the connected accounts, authorised reads and changes for their pages, and, by
 * a way of its own, what Zirma's AI asks of Google's MCP servers (docs/design/google-mcp.md). A thin wrapper over the
 * connection (google.ts), which owns the tokens; modules never see a token, only `get`, `send` and `call`. Errors
 * become ServiceError: `reconnect` when Google no longer honours the grant (Settings shows Reconnect), else `unavailable`.
 */
import { GoogleAiAsks, GoogleAiError, withGoogleAi } from "@zirma/engine-pi";
import { ServiceAsks, ServiceError, type GoogleAiService, type GoogleService } from "@zirma/module-kit";
import type { GoogleConnections, GoogleUse } from "./google.ts";

/** undici says only "fetch failed"; the reason (no DNS, connection reset, a certificate) is in its cause. */
function unreachable(error: unknown): ServiceError {
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  const why = typeof cause?.code === "string" ? cause.code : typeof cause?.message === "string" ? cause.message : "";
  return new ServiceError("unavailable", `Google could not be reached: ${(error as Error).message}${why ? ` (${why})` : ""}`);
}

function requestSignal(signal?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(20_000);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

async function googleBody(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  if (response.ok) throw new ServiceError("unavailable", "Google returned an incomplete response");
  return {};
}

/** What a call to Google's MCP servers that failed means to a module. */
function aiFailure(error: unknown): unknown {
  if (error instanceof GoogleAiAsks) {
    return new ServiceAsks({ message: error.question.message, choices: error.question.choices.map((value) => ({ value, ...(/^DENY/.test(value) ? { refuses: true } : {}) })) });
  }
  if (!(error instanceof GoogleAiError)) return error;
  if (error.status === 401) return new ServiceError("reconnect", "Google refused the access given to Zirma's AI", 401);
  if (error.status === 429) return new ServiceError("unavailable", "Google's limit on what an AI may ask for today is used up", 429);
  return new ServiceError("unavailable", error.message, error.status);
}

/** A token for an account, or why there is none, as a module is told it. */
async function tokenFor(connections: GoogleConnections, email: string, use: GoogleUse): Promise<string> {
  try {
    return await connections.accessToken(email, use);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new ServiceError(code === "broken" || code === "unknown_account" ? "reconnect" : "unavailable", (error as Error).message);
  }
}

/** A model that will be told what Google answers. `listed`: its service is on the list (ai-readers.ts). `reads`: it is
 * about to be told something of an account; `guarded`, when only such a service may be. */
export interface AiReader { listed: boolean; reads(account: string, guarded: boolean): void }

/** Google for a model, through the AI's own sign-in and Google's MCP servers. What Zirma's own client reads is for a
 * service on the list alone. No `reader`: what comes back is told to no model (a change being delivered). */
export function googleAiService(connections: GoogleConnections, reader?: AiReader, fetchImpl: typeof fetch = globalThis.fetch): GoogleAiService {
  const guarded = () => connections.status().client.source === "built-in";
  return {
    accounts: () => {
      const closed = !!reader && !reader.listed && guarded();
      return connections.status().accounts.map(({ email, ai }) => ({ email, capabilities: ai?.capabilities ?? [], broken: !!ai?.broken, ...(closed ? { unlisted: true } : {}) }));
    },
    async open(email, server, work, signal) {
      if (reader) {
        if (!reader.listed && guarded()) throw new ServiceError("unavailable", "The AI service in use may not be told of this account");
        reader.reads(email, guarded());
      }
      const token = await tokenFor(connections, email, "ai");
      try {
        return await withGoogleAi({ server, token, fetch: fetchImpl, ...(signal ? { signal } : {}) }, (calls) => work({
          call: (tool, params, outbound) => calls.call(tool, params, outbound?.question && outbound.answer ? { message: outbound.question.message, choice: outbound.answer } : undefined).catch((error: unknown) => { throw aiFailure(error); }),
        }));
      } catch (error) {
        const failure = aiFailure(error);
        if (failure instanceof ServiceError && failure.status === 401) connections.refused(email, "ai");
        throw failure;
      }
    },
  };
}

/** Google for the pages, through the account's sign-in and Google's ordinary API. */
export function googleService(connections: GoogleConnections, fetchImpl: typeof fetch = globalThis.fetch): GoogleService {
  return {
    accounts: (includeBroken) => connections.status().accounts.filter((account) => includeBroken || !account.broken).map((account) => ({ email: account.email, capabilities: account.capabilities })),
    async session(email) {
      const token = await tokenFor(connections, email, "pages");
      const refused = () => {
        connections.refused(email, "pages");
        return new ServiceError("reconnect", "Google refused the account's access", 401);
      };
      return {
        async get(url, signal) {
          let response: Response;
          try {
            response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` }, signal: requestSignal(signal) });
          } catch (error) {
            throw unreachable(error);
          }
          // 204: there is nothing to send. Gmail says so for a search that finds nothing, once `fields` leaves the answer empty.
          const body = response.status === 204 ? {} : await googleBody(response);
          if (response.status === 401) throw refused();
          if (!response.ok) {
            const reason = (body.error as { message?: unknown } | undefined)?.message;
            throw new ServiceError("unavailable", `Google answered ${response.status}${typeof reason === "string" ? `: ${reason.slice(0, 200)}` : ""}`, response.status);
          }
          return body;
        },
        async send(method, url, body, options = {}) {
          let response: Response;
          try {
            response = await fetchImpl(url, {
              method, signal: requestSignal(options.signal),
              headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...options.headers },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
          } catch (error) {
            throw unreachable(error);
          }
          if (response.status === 401) throw refused();
          return { status: response.status, body: method === "DELETE" && response.ok ? {} : await googleBody(response) };
        },
      };
    },
  };
}
