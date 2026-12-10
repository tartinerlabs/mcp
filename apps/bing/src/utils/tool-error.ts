import type { CallToolResult } from "@modelcontextprotocol/server";
import { classifyError } from "./errors.ts";
import { logger } from "./logger.ts";

/** Convert an error into an MCP tool result with `isError: true`, logging only non-sensitive fields. */
export function toToolError(tool: string, error: unknown): CallToolResult {
  const classified = classifyError(error, "mcp");
  logger.warn(
    {
      tool,
      kind: classified.kind,
      status: classified.status,
      reason: classified.reason,
      errorName: error instanceof Error ? error.name : typeof error,
    },
    "tool call failed",
  );
  return {
    isError: true,
    content: [
      { type: "text", text: `[${classified.kind}] ${classified.message}` },
    ],
  };
}
