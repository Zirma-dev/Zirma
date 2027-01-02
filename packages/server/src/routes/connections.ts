/** `/api/connections/*`: connected accounts, model sign-in and connectors (see @zirma/protocol). Only this machine,
 * except how much of its subscriptions is used, which a paired device may read. Nothing here returns a secret.
 * Errors are thrown; the listener says a GoogleError, ModelSignInError or McpConnectorError as its status (wire.ts). */
import { forgetConnectorTools, listToolGrants, revokeTool } from "@zirma/core";
import type { NewMcpConnector, ConnectionsResponse, GoogleDisconnected, McpConnectorsResponse, McpSearchResponse, Stayed } from "@zirma/protocol";
import { Type } from "@zirma/module-kit";
import { GoogleError, isGoogleCapability } from "../google.ts";
import { Fault, HttpError } from "../wire.ts";
import { ANY_OBJECT, json, need, route, type Answer, type Route, type RouteContext } from "./table.ts";

export const MODEL_USAGE_PATH = "/api/connections/models/usage";

const texts = (value: unknown): Record<string, string> | undefined => {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.values(value).every((item) => typeof item === "string")) throw new HttpError(400, "headers, env and values are names with text values");
  return value as Record<string, string>;
};

type Sent = RouteContext<Record<string, unknown>>;
const sent = { json: ANY_OBJECT };
const google = (context: RouteContext<unknown>) => need(context.options.google);
const models = (context: RouteContext<unknown>) => need(context.options.models);
const mcp = (context: RouteContext<unknown>) => need(context.options.mcp);
/** A sign-in the user started, or that it is not there any more. */
const flowState = (state: unknown, gone = "No such sign-in (finished long ago, or the home node restarted)"): Answer => (state ? json(200, state) : json(404, { error: gone }));
const FLOW = ":flow([A-Za-z0-9_-]{1,32})";

/** Ends what Zirma may do with an account (`end`), with what it kept of it gone first: all of it, or what its AI was told.
 * What was still reading it then is waited for after the answer. */
async function forgetting<T>({ body, home, ...rest }: Sent, email: string, all: boolean, end: () => Promise<T>): Promise<T & { stayed: Stayed[] }> {
  const refs = (given: unknown): string[] => {
    if (!Array.isArray(given) || !given.every((ref) => typeof ref === "string")) throw new HttpError(400, "take and keep are lists of refs");
    return given;
  };
  // A page that says nothing of what is kept was shown what there is, and keeps the rest.
  const take = refs(body.take ?? []), keep = refs(body.keep ?? home.forgetter.kept(email).wrote.map(({ ref }) => ref));
  if (!need(rest.options.google).status().accounts.some((account) => account.email === email)) throw new GoogleError("unknown_account", `Not connected: ${email}`);
  const { stayed, finish } = home.forgetter.forget(email, { pages: all, decided: true, take, keep });
  const ended = await end();
  finish().catch((error: unknown) => home.log(`google: something read of ${email} is still kept: ${error instanceof Error ? error.message : String(error)}`));
  return { ...ended, stayed };
}

/** These services name every refusal of theirs, so a bare Error out of one is the home node's fault (500, logged),
 * not something about what was sent. */
function faultless(one: Route): Route {
  return {
    ...one,
    async handle(context) {
      try { return await one.handle(context); } catch (error) {
        throw error instanceof Error && error.constructor === Error ? new Fault(error) : error;
      }
    },
  };
}

export const CONNECTION_ROUTES = [
  // Google accounts.
  route({ method: "GET", path: "/api/connections", access: "local", handle: (context) => json(200, { google: google(context).status() } satisfies ConnectionsResponse) }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/client", access: "local", body: sent,
    handle: (context) => json(200, { google: google(context).saveClient(context.body.client, context.body.for === "ai" ? "ai" : "pages") } satisfies ConnectionsResponse),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/training", access: "local", body: sent,
    handle(context) {
      const { provider, off } = context.body;
      if (typeof provider !== "string" || typeof off !== "boolean") return json(400, { error: "provider is an AI service, off is true or false" });
      google(context).sayTrainingOff(provider, off);
      return json(200, { google: google(context).status() } satisfies ConnectionsResponse);
    },
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/connect", access: "local", body: sent,
    async handle(context) {
      const { body } = context;
      const capabilities = Array.isArray(body.capabilities) ? body.capabilities : [];
      if (!capabilities.every(isGoogleCapability)) return json(400, { error: "Unknown capability" });
      if (body.account !== undefined && typeof body.account !== "string") return json(400, { error: "account is an email" });
      return json(200, { flow: await google(context).start({ capabilities, account: body.account, ai: body.ai === true }) });
    },
  }),
  route({ method: "GET", path: `/api/connections/flows/${FLOW}`, access: "local", handle: (context) => flowState(google(context).flow(context.params.flow)) }),
  route<Record<string, unknown>>({
    method: "POST", path: `/api/connections/flows/${FLOW}/cancel`, access: "local", body: sent,
    handle: (context) => flowState(google(context).cancel(context.params.flow)),
  }),
  route({
    method: "GET", path: "/api/connections/google/:email([^/]{3,200})/check", access: "local",
    handle: async (context) => json(200, await google(context).check(decodeURIComponent(context.params.email))),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/:email([^/]{3,200})/disable", access: "local", body: sent,
    handle(context) {
      const capability = context.body.capability;
      if (!isGoogleCapability(capability)) return json(400, { error: "Unknown capability" });
      return json(200, google(context).disable(decodeURIComponent(context.params.email), capability));
    },
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/:email([^/]{3,200})/ai", access: "local", body: sent,
    async handle(context) {
      const email = decodeURIComponent(context.params.email);
      if (typeof context.body.on !== "boolean") return json(400, { error: "on is true or false" });
      if (context.body.on) return json(200, { flow: await google(context).startAi(email) });
      return json(200, await forgetting(context, email, false, () => google(context).stopAi(email).then((account) => ({ account }))));
    },
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/google/:email([^/]{3,200})/disconnect", access: "local", body: sent,
    async handle(context) {
      const email = decodeURIComponent(context.params.email);
      return json(200, await forgetting(context, email, true, () => google(context).disconnect(email)) satisfies GoogleDisconnected);
    },
  }),
  route({
    method: "GET", path: "/api/connections/google/:email([^/]{3,200})/kept", access: "local",
    handle: (context) => json(200, context.home.forgetter.kept(decodeURIComponent(context.params.email))),
  }),

  // Model sign-in: providers, signing in and out, importing keys from Pi.
  route({ method: "GET", path: "/api/connections/models", access: "local", handle: async (context) => json(200, await models(context).describe()) }),
  route({
    method: "GET", path: MODEL_USAGE_PATH, access: "device",
    handle: async (context) => json(200, await models(context).usage(context.query.get("fresh") === "1")),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/models/import", access: "local", body: sent,
    async handle(context) {
      const providers = Array.isArray(context.body.providers) ? context.body.providers.filter((item): item is string => typeof item === "string") : [];
      return json(200, await models(context).importFromPi(providers));
    },
  }),
  route({ method: "GET", path: `/api/connections/models/flows/${FLOW}`, access: "local", handle: (context) => flowState(models(context).flow(context.params.flow)) }),
  route<{ promptId: string; value: string }>({
    method: "POST", path: `/api/connections/models/flows/${FLOW}/answer`, access: "local", body: { json: Type.Object({ promptId: Type.String(), value: Type.String() }) },
    handle: (context) => json(200, models(context).answer(context.params.flow, context.body.promptId, context.body.value)),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: `/api/connections/models/flows/${FLOW}/cancel`, access: "local", body: sent,
    handle: (context) => flowState(models(context).cancel(context.params.flow), "No such sign-in"),
  }),
  route<{ method: "oauth" | "api_key" }>({
    method: "POST", path: "/api/connections/models/:provider([a-z0-9][a-z0-9._-]{0,63})/login", access: "local",
    body: { json: Type.Object({ method: Type.Union([Type.Literal("oauth"), Type.Literal("api_key")]) }) },
    handle: async (context) => json(200, await models(context).start(context.params.provider, context.body.method)),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/models/:provider([a-z0-9][a-z0-9._-]{0,63})/logout", access: "local", body: sent,
    handle: async (context) => json(200, await models(context).logout(context.params.provider)),
  }),

  // Connectors (MCP servers): the list and the catalog, adding and removing, signing in.
  route({
    method: "GET", path: "/api/connections/mcp", access: "local",
    async handle(context) {
      const listed = await mcp(context).describe();
      // What the user allows always is the core's (docs/design/engine-seam.md §3.1.2); each connector shows its own.
      const grants = listToolGrants(context.home.world);
      const servers = listed.servers.map((server) => {
        const allowed = grants.filter((grant) => grant.server === server.name).map((grant) => grant.tool);
        return allowed.length ? { ...server, allowed } : server;
      });
      return json(200, { ...listed, servers } satisfies McpConnectorsResponse);
    },
  }),
  route<{ tool: string }>({
    // Takes "Always allow" back for one tool: it asks again.
    method: "POST", path: "/api/connections/mcp/:name/ask-again", access: "local", body: { json: Type.Object({ tool: Type.String({ minLength: 1, maxLength: 200 }) }) },
    handle: (context) => {
      revokeTool(context.home.world, context.params.name, context.body.tool);
      return json(200, {});
    },
  }),
  route<{ query: string }>({
    method: "POST", path: "/api/connections/mcp/search", access: "local", body: { json: Type.Object({ query: Type.String({ pattern: "\\S" }) }) },
    handle: async (context) => json(200, { results: await mcp(context).search(context.body.query) } satisfies McpSearchResponse),
  }),
  route<Record<string, unknown>>({
    method: "POST", path: "/api/connections/mcp", access: "local", body: sent,
    async handle(context) {
      const { body } = context;
      const text = (key: string) => (typeof body[key] === "string" ? body[key] as string : undefined);
      const input: NewMcpConnector = {
        catalog: text("catalog"), token: text("token"), found: text("found"), registry: text("registry"), values: texts(body.values), runs: text("runs"),
        name: text("name"), url: text("url"), command: text("command"),
        ...(Array.isArray(body.args) ? { args: body.args.filter((item): item is string => typeof item === "string") } : {}),
        headers: texts(body.headers), env: texts(body.env),
      };
      return json(200, await mcp(context).add(input));
    },
  }),
  route({ method: "GET", path: `/api/connections/mcp/flows/${FLOW}`, access: "local", handle: (context) => flowState(mcp(context).flow(context.params.flow)) }),
  route<Record<string, unknown>>({
    method: "POST", path: `/api/connections/mcp/flows/${FLOW}/cancel`, access: "local", body: sent,
    handle: (context) => flowState(mcp(context).cancel(context.params.flow)),
  }),
  ...(["login", "logout", "check", "remove", "enable", "disable"] as const).map((action) => route<Record<string, unknown>>({
    method: "POST", path: `/api/connections/mcp/:name/${action}`, access: "local", body: sent,
    async handle(context: Sent) {
      const servers = mcp(context), name = context.params.name;
      if (action === "login") return json(200, await servers.login(name));
      if (action === "logout") return json(200, await servers.logout(name));
      if (action === "check") return json(200, await servers.check(name));
      if (action === "remove") {
        await servers.remove(name);
        // A new connector under the same name starts by asking.
        forgetConnectorTools(context.home.world, name);
        return json(200, {});
      }
      return json(200, await servers.setEnabled(name, action === "enable"));
    },
  })),
].map(faultless);
