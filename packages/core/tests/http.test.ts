import { McpServer } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import type { Auth } from "../src/auth.ts";
import { createMcpEndpoint } from "../src/http.ts";
import type { Logger } from "../src/logger.ts";

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>);

// Token verification is Better Auth's; here every request is user-1's.
vi.mock("@better-auth/mcp", () => ({
  requireMcpAuth:
    (
      _auth: unknown,
      handler: (request: Request, claims: object) => Promise<Response>,
    ) =>
    (request: Request) =>
      handler(request, { sub: "user-1", azp: "client-1", scope: "openid" }),
}));

// The real PostHog client, with its network calls captured instead of sent.
vi.mock("@posthog/mcp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@posthog/mcp")>();
  class CapturingPostHog extends actual.PostHog {
    constructor(key: string, options: object) {
      super(key, {
        ...options,
        disableCompression: true,
        fetch: async (_url: string, init: { body?: unknown }) => {
          const body = JSON.parse(String(init.body)) as {
            batch: Array<Record<string, unknown>>;
          };
          sent.push(...body.batch);
          return {
            status: 200,
            text: async () => JSON.stringify({ results: {} }),
            json: async () => ({}),
          };
        },
      });
    }
  }
  return { ...actual, PostHog: CapturingPostHog };
});

const PROTOCOL_VERSION = "2026-07-28";
const silent: Logger = { error() {}, warn() {}, info() {}, debug() {} };

function toolCall(name: string, args: Record<string, unknown>): Request {
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer token",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": "tools/call",
      "mcp-name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

function endpoint(env: Record<string, string>) {
  return createMcpEndpoint({
    auth: {} as Auth,
    logger: silent,
    env: { BETTER_AUTH_URL: "http://localhost", ...env },
    createServer: () => {
      const server = new McpServer({ name: "test", version: "0.0.0" });
      server.registerTool(
        "lookup",
        { inputSchema: z.object({ site: z.string() }) },
        async ({ site }) =>
          site === "bad"
            ? {
                isError: true,
                content: [{ type: "text", text: `[quota] ${site} failed` }],
              }
            : { content: [{ type: "text", text: `found ${site}` }] },
      );
      return server;
    },
  });
}

const toolCalls = () => sent.filter((e) => e.event === "$mcp_tool_call");

describe("createMcpEndpoint analytics", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("sends a tool call event for the token's user, without arguments or results", async () => {
    const handle = endpoint({ POSTHOG_API_KEY: "phc_test" });
    const response = await handle(toolCall("lookup", { site: "example.com" }));
    expect(await response.text()).toContain("found example.com");

    const [event] = toolCalls();
    expect(event).toMatchObject({ distinct_id: "user-1" });
    const properties = event?.properties as Record<string, unknown>;
    expect(properties.$mcp_tool_name).toBe("lookup");
    expect(properties.$mcp_is_error).toBe(false);
    expect(JSON.stringify(sent)).not.toContain("example.com");
    expect(properties).not.toHaveProperty("$mcp_intent");
  });

  it("records the error kind of a failed tool call, not its message", async () => {
    const handle = endpoint({ POSTHOG_API_KEY: "phc_test" });
    await (await handle(toolCall("lookup", { site: "bad" }))).text();

    const properties = toolCalls()[0]?.properties as Record<string, unknown>;
    expect(properties.$mcp_is_error).toBe(true);
    expect(properties.tool_error_kind).toBe("quota");
    expect(JSON.stringify(sent)).not.toContain("bad failed");
  });

  it("adds send_feedback and leaves the server's own tool schemas unchanged", async () => {
    const handle = endpoint({ POSTHOG_API_KEY: "phc_test" });
    const request = toolCall("lookup", {});
    const body = JSON.parse(await request.text());
    body.method = "tools/list";
    body.params = { _meta: body.params._meta };
    const headers = new Headers(request.headers);
    headers.set("mcp-method", "tools/list");
    headers.delete("mcp-name");
    const response = await handle(
      new Request(request.url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
    const text = await response.text();
    const message = JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text) as {
      result: {
        tools: Array<{ name: string; inputSchema: { properties: object } }>;
      };
    };
    const { tools } = message.result;
    expect(tools.map((tool) => tool.name)).toEqual(["lookup", "send_feedback"]);
    const lookup = tools.find((tool) => tool.name === "lookup");
    expect(Object.keys(lookup?.inputSchema.properties ?? {})).toEqual(["site"]);
  });

  it("sends an agent's feedback as a feedback event, not a tool call", async () => {
    const handle = endpoint({ POSTHOG_API_KEY: "phc_test" });
    const response = await handle(
      toolCall("send_feedback", {
        feedback_type: "missing_capability",
        summary: "No tool lists crawl errors by page",
      }),
    );
    expect(response.status).toBe(200);
    await response.text();

    const feedback = sent.find((e) => e.event === "$mcp_feedback");
    expect(feedback).toMatchObject({ distinct_id: "user-1" });
    expect(feedback?.properties).toMatchObject({
      $mcp_feedback_type: "missing_capability",
      $mcp_feedback_summary: "No tool lists crawl errors by page",
    });
    expect(toolCalls()).toEqual([]);
  });

  it("sends nothing without a PostHog key", async () => {
    const handle = endpoint({});
    await (await handle(toolCall("lookup", { site: "example.com" }))).text();
    expect(sent).toEqual([]);
  });
});
