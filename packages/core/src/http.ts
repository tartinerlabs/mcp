import { requireMcpAuth } from "@better-auth/mcp";
import {
  type AuthInfo,
  type CallToolResult,
  createMcpHandler,
  type McpServer,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { instrument, type McpAnalytics, PostHog } from "@posthog/mcp";
import { type Auth, mcpResource } from "./auth.ts";
import { type Env, processEnv } from "./env.ts";
import type { Logger } from "./logger.ts";

export interface McpEndpointOptions {
  auth: Auth;
  logger: Logger;
  /** Builds a fresh server per request, acting as the token's user. */
  createServer: (authInfo: AuthInfo | undefined) => McpServer;
  /** @default process.env */
  env?: Env;
}

/**
 * What PostHog records about a tool call: its name, duration, outcome and the
 * calling client, never arguments, results or error text (users' site data),
 * and no `context`, `llm_model` or `conversation_id` arguments added to tools.
 * Agents also get a `send_feedback` tool, whose reports are sent as
 * `$mcp_feedback` events.
 */
const ANALYTICS_OPTIONS = {
  collectFeedback: true,
  context: false,
  captureModel: false,
  enableConversationId: false,
  captureParameters: false,
  captureResponses: false,
  captureErrorMessages: false,
} as const;

/** The `[kind]` that `toToolError` puts first in a failed result, e.g. `auth` or `quota`. */
function toolErrorKind({ result }: { result: unknown }) {
  const { isError, content } = (result ?? {}) as Partial<CallToolResult>;
  const first = isError ? content?.[0] : undefined;
  const kind =
    first?.type === "text" ? /^\[(\w+)\]/.exec(first.text)?.[1] : undefined;
  return kind ? { tool_error_kind: kind } : null;
}

/** Sends the request's analytics once the response body has been sent, so the function stays alive until then. */
async function flushAfter(
  response: Response,
  analytics: McpAnalytics,
): Promise<Response> {
  if (!response.body) {
    await analytics.flush();
    return response;
  }
  const body = response.body.pipeThrough(
    new TransformStream({ flush: () => analytics.flush() }),
  );
  return new Response(body, response);
}

/** The raw access token (Bearer or DPoP scheme) already verified by requireMcpAuth. */
function presentedToken(request: Request): string {
  return (request.headers.get("authorization") ?? "").replace(/^\S+\s+/, "");
}

/**
 * The MCP endpoint: Origin validation, then Better Auth's
 * `requireMcpAuth`, then the stateless MCP handler acting as the token's user.
 */
export function createMcpEndpoint({
  auth,
  logger,
  createServer,
  env = processEnv(),
}: McpEndpointOptions): (request: Request) => Promise<Response> {
  const resource = mcpResource(env);

  // Tool-call analytics, only when a PostHog project token is set.
  const posthog = env.POSTHOG_API_KEY
    ? new PostHog(env.POSTHOG_API_KEY, {
        host: env.POSTHOG_HOST ?? "https://us.i.posthog.com",
      })
    : undefined;
  // The handler passes each request's AuthInfo through to the factory unchanged.
  const analyticsFor = new WeakMap<AuthInfo, McpAnalytics>();

  const buildServer = (authInfo: AuthInfo | undefined): McpServer => {
    const server = createServer(authInfo);
    const userId = authInfo?.extra?.userId;
    if (posthog && authInfo && typeof userId === "string") {
      analyticsFor.set(
        authInfo,
        instrument(server, posthog, {
          ...ANALYTICS_OPTIONS,
          identify: { distinctId: userId },
          resultProperties: toolErrorKind,
          logger: (message) =>
            logger.warn({ message }, "PostHog MCP analytics"),
        }),
      );
    }
    return server;
  };

  const handler = createMcpHandler((ctx) => buildServer(ctx.authInfo), {
    // Only the 2026-07-28 protocol: @better-auth/mcp does not support 2025-era clients.
    legacy: "reject",
    // Refuse subscriptions/listen: the stream would stay open until the
    // function times out, and the tool list never changes at runtime.
    maxSubscriptions: 0,
    onerror: (error) =>
      logger.error(
        { errorName: error.name, errorMessage: error.message },
        "MCP HTTP error",
      ),
  });

  const authorised = requireMcpAuth(
    auth,
    async (request, claims) => {
      const authInfo: AuthInfo = {
        token: presentedToken(request),
        clientId: String(claims.azp ?? claims.client_id ?? ""),
        scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
        expiresAt: claims.exp,
        resource: new URL(resource),
        extra: { userId: claims.sub },
      };
      const response = await handler.fetch(request, { authInfo });
      const analytics = analyticsFor.get(authInfo);
      return analytics ? flushAfter(response, analytics) : response;
    },
    { resource },
  );

  return async (request) => {
    // No allowlist: requests from web pages (with an Origin) are refused.
    const badOrigin = originValidationResponse(request, []);
    if (badOrigin) return badOrigin;
    return authorised(request);
  };
}
