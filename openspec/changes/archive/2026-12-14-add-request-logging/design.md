# Design

## Context

The motivation is in proposal.md (Why). The required record contents are in `specs/request-logging/spec.md`.

Current state:
- `middleware.ts` registers, in order: telemetry init on `/api/*`, then `requireUser()` on `/api/*` and `/oauth/*`. `index.ts` exports the Hono app as the Worker default and `BugReportWorkflow` as a named export. The workflow runs outside Hono.
- Signals are plain `console.*` calls deep in modules that don't see the Hono context: `loadMcpTools` (via `Promise.allSettled`), the guardrail middleware (runs inside the model stream, after the response has started), the OAuth token store (reached through the MCP credential source), and `generateFollowups` (runs in the outer stream's `onEnd`).
- `wrangler.jsonc` has `"observability": { "enabled": true }` and `nodejs_compat`.
- Installed: `hono@4.12.31`, `ai@7.1.1`. Inspected: `evlog@2.40.1` (no runtime dependencies; `hono >=4.13.17` and `ai` are optional peers).

Facts checked in source during exploration that shape the decisions below:
1. evlog's defaults, from its core: `pretty = config.pretty ?? isDev()` and `redact = config.redact ?? !isDev()`, where `isDev()` is `process.env.NODE_ENV !== "production"`. Under `nodejs_compat`, `process` exists, and whether `NODE_ENV` is set in a deployed Worker is not guaranteed.
2. With `pretty: false`, evlog writes `console[level](JSON.stringify(event))`.
3. AI SDK 7.1.1 (`dist/index.js`, about line 5323): `telemetry.integrations` given per call **replaces** the global integrations from `registerTelemetry`. It does not add to them.

## Goals / Non-Goals

**Goals:**
- Every `/api` and `/oauth` request, and every workflow step attempt, yields exactly one queryable JSON record in Workers Logs.
- Signals are attached where the decision is made, without changing any module's behavior or responses.

**Non-Goals:**
- Sampling. Volume is course scale; revisit if Workers Logs limits or cost become a concern.
- External drains (Axiom, OTLP, Langfuse logs).
- Frontend or client-side logging (`evlog/browser`, `evlog/http`).
- Logging for static asset requests, which never reach the Worker code (`run_worker_first` covers only `/api/*` and `/oauth/*`).
- Changing Langfuse tracing. That is `telemetry-coverage`'s scope.

## Decisions

### evlog's Hono middleware, registered first
`app.use("*", evlog(...))` (or scoped to `/api/*` and `/oauth/*`) goes at the top of `registerMiddleware`, before telemetry and `requireUser()`. That way a 401 from Clerk still lands in a record, and `requireUser` can set `user.id` on success. The middleware already waits to write the record until the body of a streaming response (AI SDK UI stream / `text/event-stream`) finishes, which is what "Records for streamed responses" needs.

Alternative considered: `withEvlog` from `evlog/workers` around the whole fetch handler. It would also cover requests that miss all routes, but it duplicates what the Hono middleware gives (route-aware paths, `c.get('log')`). Requests outside `/api` and `/oauth` are assets that don't run Worker code anyway.

### Configure from `ENVIRONMENT`, explicitly
One `src/logging.ts` holds `loggerOptions(env)`, which returns `{ pretty: env.ENVIRONMENT === "development", redact: <see below>, env: { service: "chatbot", environment: env.ENVIRONMENT } }`. Nothing relies on evlog's `NODE_ENV` detection (fact 1). Production therefore always gets single-line JSON (fact 2), which Workers Logs indexes as fields.

### Redaction: evlog's built-ins plus explicit secret paths, and nothing secret is set in the first place
The main protection is not putting secrets on the record: field helpers in `logging.ts` take typed, already-safe values (ids, names, counts, error messages). Error messages pass through `mapGatewayError` where one exists. evlog's redaction is a second line of defense: enable its built-ins (emails, bearer tokens, JWTs) in production, and add path rules for any header-like field (`*.authorization`, `*.cookie`, `*.token`). A unit test feeds known secret shapes (a gateway token, a `Bearer …` value, a JWT) through a record and asserts none survive.

### Pass the logger explicitly; don't use `useLogger()` / AsyncLocalStorage
Deep modules get the request logger as an argument through objects they already receive:
- `loadMcpTools` stops logging and returns per-server outcomes (`{ loaded: string[], skipped: { name, reason }[] }`). The route sets them on the record. This also makes the outcome testable.
- `createGuardrails(env, gateway, log)`: the middleware records the tier, blocks and fail-open events.
- The MCP credential context (which already carries `userId`) gains an optional `log`, used by the OAuth token store for refreshed and dropped events.
- `generateFollowups` returns or throws as today. The route records the failure as a warning.

Alternative considered: `useLogger()` via AsyncLocalStorage (`nodejs_compat` makes it available). Rejected: guardrail and follow-up code runs from stream callbacks after the handler has returned. Whether the ALS context survives into those callbacks is not something to rely on, and an explicit argument shows the dependency in the type signature and the tests.

### No evlog AI layer
`evlog/ai` stays unused:
- Its per-call integration would replace Langfuse's global integration (fact 3).
- `ai.wrap` would have to be ordered against the existing guardrail `wrapLanguageModel`.
- Its cost estimate applies one model's price to every token and ignores gateway cache hits, so it would disagree with `metadata.usage`.

The route copies `usage.ts`'s `MessageUsage` onto the record in the outer stream's `onEnd`, next to the D1 save. Timing fields such as time to first chunk are left out. If wanted later, the route can measure them itself.

### Workflow: one logger per step attempt
Inside each `step.do`, create a logger with `createWorkersLogger` (or `createLogger` with `loggerOptions`), set `{ workflow: { instanceId, step, attempt outcome }, user: { id }, chat: { id } }`, and emit in a `finally` inside the step. Emitting inside the step means a workflow replay doesn't write a second record for a step that already completed. Records never include the log or draft text (spec: Workflow step records).

### Invocation logs off
In `wrangler.jsonc`: `"observability": { "enabled": true, "logs": { "invocation_logs": false } }`. Check the exact key against the current Wrangler schema during implementation. Workers Logs keeps `console` output, which is where records go.

### `console.*` outside requests stays
`skills/discovery.ts` parses `SKILL.md` files at module load, with no request in scope. Its `console.error` calls stay as they are.

## Risks / Trade-offs

- [Hono 4.12 to 4.13 upgrade changes behavior] → upgrade alone first, as its own task, and run the full backend test suite before adding evlog.
- [A record isn't written if the Worker is cut off before the stream ends] → same exposure as today's telemetry flush. The middleware writes the record when the body finishes. A client disconnect still ends the stream, so check that a record is written in that case too (task).
- [Turning off invocation logs loses Cloudflare's automatic per-request lines, including for uncaught exceptions] → the middleware writes the record for errors that Hono catches. Verify that a thrown route error still yields a record with status 500 before turning invocation logs off.
- [Workers Logs line size limit truncates a large record] → records carry no content, only ids, counts and short error messages; cap error messages in the field helpers.
- [Redaction misses a secret shape] → the main protection is never setting secrets on the record (typed helpers). The redaction test covers known shapes.
- [Signals moving from `console.*` to records change existing spec wording such as "is logged"] → still true: the signal is logged, as a field of the request's record. No delta is needed for `auth`, `guardrails`, `mcp-client` or `skills`.

## Migration Plan

1. Land the Hono upgrade alone. Tests pass.
2. Land evlog with records in development. Compare records under `pnpm dev`.
3. Deploy with invocation logs still **on**. Query a day of records in Workers Logs next to the invocation logs.
4. Turn invocation logs off.

Rollback: revert the change. Turning invocation logs back on is a one-line config revert.

## Open Questions

- ~~Exact `wrangler.jsonc` key for disabling invocation logs~~ Confirmed in Wrangler 4.112's config schema: `observability.logs.invocation_logs: false` ("Set to false to disable invocation logs"). `wrangler.jsonc` sets `logs: { enabled: true, invocation_logs: false }` next to `enabled: true`; `pnpm build` (dry run) accepts it with no config warnings.
- Whether evlog's request id should reuse Cloudflare's `cf-ray` for correlation with Cloudflare's own dashboards (a configuration detail).
