# Proposal

## Why

Outside the model calls traced in Langfuse, the backend's operational signals are 16 unrelated `console.warn`/`console.error` lines: Clerk failures, MCP servers skipped, guardrail blocks, dropped OAuth tokens, failed chat saves. They carry no request id, user, chat, route or duration. Answering "why was this chat slow, and why did it have no issue-tracker tools?" means stitching together lines that share nothing. One structured record per request (a "wide event", via [evlog](https://www.evlog.dev)) in Workers Logs, which already receives these logs and indexes JSON fields, makes that a single query. No new vendor or secret is needed.

## What Changes

- Add `evlog` and its Hono middleware on `/api/*` and `/oauth/*`. Each request writes one JSON record when it finishes. For streaming chat responses that is when the stream ends. The record holds route, method, status, duration, user id and request id.
- The code that already makes these decisions adds fields to the request's record: chat (id, model, effort, saved), MCP (servers loaded, skipped and why), guardrail (tier, blocked, categories), usage (tokens, cost and gateway cache hits, copied from `usage.ts`) and issue-tracker auth (refreshed, dropped). The chat id doubles as the link to the Langfuse session.
- The `console.*` calls inside request handling become fields or warnings on that record. Calls that run outside a request (skills discovery at module load) stay as they are.
- The bug-report workflow's steps each write their own record, with the instance id, step, starter and originating chat id.
- Output is set explicitly from `ENVIRONMENT`, never from `NODE_ENV`: JSON (not pretty-printed) and redaction on in production. Secrets (gateway token, OAuth tokens, Clerk tokens) never reach a record.
- evlog's AI SDK layer (`evlog/ai`: `ai.wrap`, `createAIMiddleware`, `createEvlogIntegration`) is **not** used. Langfuse keeps the per-call traces and `usage.ts` stays the source of cost.
- Workers *invocation* logs are turned off, so a request isn't logged twice. Workers observability stays on.
- Hono is upgraded to `>=4.13.17` (evlog's peer requirement; `4.12.31` is installed).
- No external log drain. Workers Logs is the only destination.

## Capabilities

### New Capabilities

- `request-logging`: one structured, redacted record per backend request and per workflow step, written to Workers Logs. Covers which fields each record carries and where they come from, secret handling, output format by environment, and how records relate to Langfuse traces.

### Modified Capabilities

- `deployment`: the "Production configuration" requirement keeps observability on but turns off invocation logs, because request records replace them.

## Impact

- **Backend**:
  - `src/index.ts`: evlog Hono middleware and logger setup.
  - `routes/chat.ts`, `auth/clerk.ts`, `mcp/index.ts`, `mcp/raw-loader.ts`, `guardrails/*`, `oauth/tokens.ts`, `structured/followups.ts`, `ai/ollama.ts`, `routes/connections.ts`: `console.*` calls become record fields.
  - `workflows/bug-report.ts`: a logger per step.
  - New `src/logging.ts`: config and field helpers.
- **Config**: `wrangler.jsonc` `observability` turns invocation logs off.
- **Dependencies**: `evlog` (no runtime dependencies; `ai` and `hono` are optional peers); `hono` upgraded to `>=4.13.17`.
- **Sequencing**: lands after `telemetry-coverage` tasks 1.2 and 2.2, which edit the same parts of `routes/chat.ts` and the workflow's `draft` step.
- **Unchanged**: Langfuse traces, `telemetry.ts`, `metadata.usage`, API responses.
