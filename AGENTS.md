# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Commands

pnpm only (`pnpm-lock.yaml`, pnpm 12 and Node declared in `devEngines`). pnpm workspace with Turborepo (`turbo.json`): the Google Search Console server lives in `apps/gsc`, the PageSpeed Insights + Chrome UX Report command-line tool in `apps/pagespeed` (not an MCP server and not hosted: a Commander CLI like `apps/index-now`, with `createProgram(getClient)` in `src/cli.ts` wiring `analyze`, `crux` and `crux-history`, one file each in `src/commands/` exporting a Zod input schema and a function taking the `PageSpeedClient` (`src/google/client.ts`, the seam tests mock); the client is resolved inside each command, so `--help` works without a key; the key comes only from `GOOGLE_API_KEY`, never a flag, and is sent as the `x-goog-api-key` header; results are JSON on stdout, errors go to stderr as `[kind] message` and a failure exits with code 1; it does not depend on `@repo/core`), the IndexNow command-line tool in `apps/index-now` (not an MCP server and not hosted: a Commander CLI run from a checkout, with the commands defined by `createProgram` in `src/cli.ts` and `src/index.ts` as the entry point; it runs on the user's machine because IndexNow permanently rate-limits cloud egress IPs; `submit` runs `runSubmission` (`src/indexnow/submission.ts`) in-process, checking the site's `<key>.txt` and retrying IndexNow on 5xx/network errors (429 fails fast), and `verify` only checks the key file; results are JSON on stdout, retry progress and errors go to stderr, and a failure exits with code 1; tests drive `createProgram` with a mocked `IndexNowClient`; it does not depend on `@repo/core`), the Bing Webmaster Tools MCP server and command-line tool in `apps/bing` (the server is hosted on Vercel like `apps/gsc`: the Hono app is `src/app.ts`, because `src/index.ts` is the CLI's entry point, and its tools in `src/tools/` act as each user's Bing account linked at `/connect` (`src/connect.ts`) through Bing's OAuth, with `getUserBingClient` in `src/bing/user-client.ts` and `toToolError` in `src/utils/tool-error.ts` kept out of the CLI's imports; the CLI is a Commander CLI like `apps/pagespeed`, with `createProgram(getClient)` in `src/cli.ts` wiring `sites`, `url-info`, `crawl-stats`, `crawl-issues`, `sitemaps` and `performance`, one file each in `src/commands/`; `src/bing/client.ts` (`BingClient`, the seam tests mock) calls `https://ssl.bing.com/webmaster/api.svc/json/<Method>`, unwraps WCF's `{"d": ...}` and converts `/Date(ms)/` to ISO strings; the user's own API key comes only from `BING_API_KEY`, never a flag, and Bing takes it only as the `apikey` query parameter, so request URLs are secret: the client never puts one into an error, keeps only the error code of a failed fetch and blanks the key in anything Bing echoes back; results are JSON on stdout, errors go to stderr as `[kind] message` and a failure exits with code 1; the CLI's code does not import `@repo/core`; the API key path is unverified against real Bing), provider-neutral auth/HTTP code shared by apps lives in `packages/core` (`@repo/core`: env is passed in (default `process.env`), Node only (`createAuth` uses `@better-auth/cimd/node` and node-postgres on Neon, with no Workers or D1 options); compiled to `dist/` because Vercel does not compile workspace TypeScript; types resolve to `src/`), and Biome and semantic-release run from the root. Each app's `biome.json` and `turbo.json` extend the root ones (`"extends": "//"` / `["//"]`); declare an app's env vars in its own `turbo.json` (Turborepo runs in strict env mode). Paths and app commands below are relative to `apps/gsc` unless noted.

```sh
pnpm check                          # root: biome lint + turbo typecheck/test — what CI runs, plus `pnpm build`
pnpm test                           # root: turbo run test
pnpm format                         # root: biome format --write
pnpm build                          # root: turbo run build → apps/*/dist/
pnpm vitest run tests/tools.test.ts # single file
pnpm vitest run -t "search_analytics"  # single describe/test by name
pnpm db:push                        # sync schema to the Neon development branch
pnpm db:migrate                     # apply committed migrations (also runs as `vercel-build`)
```

Tests need no database, network or Google credentials: they drive `createServer` with a mocked `GscClient` (`tests/helpers.ts` → `mockClient`, `mcpRequest`, `createTestClient`) and never import `src/lib/auth.ts`.

## Architecture

A stateless Streamable HTTP MCP server for read-only Google Search Console access, deployed to Vercel as a single Hono function (`vercel.ts`: region `sin1`). TypeScript runs as native ESM with `.ts` import extensions (`rewriteRelativeImportExtensions`, `erasableSyntaxOnly` — no enums/namespaces/parameter properties).

Request flow:

1. `src/index.ts` — Hono app routing `/api/auth/*` and `/.well-known/*` to Better Auth, `POST /mcp` to `handleMcp`, and `/sign-in` + `/consent` to `src/pages.ts`.
2. `src/http.ts` — `createMcpEndpoint` from `packages/core/src/http.ts`: Origin validation (requests from web pages are refused), then `requireMcpAuth` from `@better-auth/mcp` verifies the JWT access token and maps claims to `AuthInfo` with `extra.userId = sub`, then `createMcpHandler` builds a fresh `McpServer` per request.
3. `src/server.ts` — `createServer(getClient)` registers `ping` plus one tool per file in `src/tools/`, and serves the skills in `src/skills.ts` (MCP skills extension, `extensions: [skills]`; inline `memorySkillFiles` loaded once with `strict: true`, so the Vercel bundle needs no extra files; a skill names tools in backticks and `tests/server.test.ts` checks them). Each `register*Tool(server, getClient)` takes a lazy `GscClientProvider` so credentials are resolved inside the tool call and auth failures surface as tool errors, not HTTP errors.
4. `src/google/client.ts` — `getUserGscClient(userId)` loads the user's Google account via Better Auth's internal adapter, checks the `webmasters.readonly` scope was actually granted, gets/refreshes the Google access token via `auth.api.getAccessToken`, and wraps `@googleapis/searchconsole` behind the narrow `GscClient` interface (the seam tests mock).

Auth (`src/lib/auth.ts` calls `createAuth` from `packages/core/src/auth.ts` with the app's scopes): Better Auth is the OAuth 2.1 authorisation server for MCP clients — Google as the only social provider (offline access, encrypted tokens), JWT plugin, `mcp` plugin (resource = `${BETTER_AUTH_URL}/mcp`), and CIMD (client ID metadata documents; dynamic client registration is off). `/sign-in` and `/consent` (`createPages` in `packages/core/src/pages.ts`) verify Better Auth's signed query and render minimal HTML with strict CSP.

Tool conventions (follow when adding a tool):
- Zod 4 input schemas (`import * as z from "zod"`); shared ones such as `siteUrlSchema` live in `src/schemas/common.ts`.
- Annotate `readOnlyHint: true`; `tests/server.test.ts` asserts the exact tool list and that every tool is read-only. The one exception is `submit_sitemap`, registered only with `createServer(getClient, { allowWrite: true })` (`GSC_ENABLE_WRITE=true`, which also swaps the Google scope to `webmasters`).
- Return JSON as a text content block; wrap the body in `try/catch` and return `toToolError(toolName, error)`. `src/utils/errors.ts` classifies Google/Gaxios/network errors into `[invalid_input|auth|permission|quota|not_found|unavailable|network|unexpected]` messages. Throw `CredentialsError` for sign-in problems.
- Log only through `src/utils/logger.ts` (`createLogger` from `packages/core`: JSON lines on `console` with redaction of tokens/secrets/headers); never log tokens or put them in tool results.

## Database

Drizzle ORM 1.0 RC on Neon Postgres (`src/db/index.ts`, node-postgres, relations v2). `drizzle.config.ts` uses `DATABASE_URL_UNPOOLED` and `schemaFilter: ["public"]` (Neon Auth owns `neon_auth`).

- `src/db/schema/auth.ts` is generated by the Better Auth CLI (`pnpm auth:generate`, needs `BETTER_AUTH_URL`) and `drizzle/` is generated by Drizzle Kit. Never hand-edit either; both are excluded from Biome.
- Neon `development` branch: iterate with `pnpm db:push`. `production` branch: schema changes only via committed migrations. Do not run `pnpm db:generate` unless explicitly asked.

## Environment

Required: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (must exactly match the URL clients use for `/mcp`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Optional: `GSC_ENABLE_WRITE` (`apps/gsc` only), `LOG_LEVEL`, `POSTHOG_API_KEY` and `POSTHOG_HOST` (tool-call analytics through `@posthog/mcp` in `createMcpEndpoint`; arguments, results, error text and the intent, model and conversation arguments are off; with a key set, the SDK also lists a `send_feedback` tool whose reports become `$mcp_feedback` events). `apps/bing` also requires `BING_CLIENT_ID` and `BING_CLIENT_SECRET` (the OAuth client registered in Bing Webmaster Tools with redirect URI `${BETTER_AUTH_URL}/api/auth/callback/bing`). `apps/index-now` and `apps/pagespeed` are command-line tools and need none of these; the `apps/bing` CLI reads `BING_API_KEY` (from Bing Webmaster Tools, Settings, API Access) when a command runs; `apps/pagespeed` reads `GOOGLE_API_KEY` (PageSpeed Insights API and Chrome UX Report API enabled) when a command runs. See README for Google Cloud and Vercel setup. Vercel Deployment Protection blocks the self-hosted JWKS fetch and OAuth flow on preview deployments.

## MCP elicitation and tasks

Spec reference: MCP 2026-07-28 (`modelcontextprotocol.io/specification/2026-07-28`). Client support varies (Claude clients included), so check the client's advertised capabilities and keep every tool working when they are absent.

- **Elicitation** (client capability `elicitation`): during a tool call the server sends `elicitation/create` to ask the user for input. Form mode (`mode: "form"` or omitted) sends `message` + `requestedSchema` (flat object of string/number/boolean/enum properties) and gets `content` back; URL mode (`mode: "url"`) sends `message` + `url` for out-of-band steps (OAuth, API keys, payments) and gets no data back. Responses are `accept` (submitted), `decline` (explicit no) or `cancel` (dismissed); handle each. Never request secrets via form mode. Candidate use: confirming `submit_sitemap` (`apps/gsc`) before writing.
- **Tasks** (extension `io.modelcontextprotocol/tasks`, negotiated under `capabilities.extensions` by both sides): the server returns a task handle instead of blocking; the client polls `tasks/get` for status/result and sends mid-flight input with `tasks/update` (no `tasks/result` or `tasks/list` in this revision; servers may return handles unsolicited).
- Both need server-to-client messages or durable state across requests; our servers build a fresh `McpServer` per stateless Streamable HTTP request (Vercel), so confirm the round-trip works on the deployed runtime before relying on either.
