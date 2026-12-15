# Tasks

Start after `telemetry-coverage` tasks 1.2 and 2.2 have landed: they edit the same parts of `routes/chat.ts` and the workflow's `draft` step.

## 1. Hono upgrade

- [x] 1.1 Upgrade `hono` in `packages/backend` to `>=4.13.17` (evlog's peer requirement), on its own with no evlog yet. Verify `pnpm --filter backend typecheck` and `pnpm --filter backend test` pass, and a chat turn still streams under `pnpm dev`.

## 2. Request records

- [x] 2.1 Add `evlog` (pinned to the inspected minor, `2.40.x`) and create `src/logging.ts` with `loggerOptions(env)` (`pretty` only when `ENVIRONMENT=development`, redaction on otherwise, service `chatbot`, environment from `ENVIRONMENT`) and typed field helpers that cap error-message length. Verify with `logging.test.ts`: production options give JSON with redaction on, even with `NODE_ENV` unset.
- [x] 2.2 Register evlog's Hono middleware first in `registerMiddleware` (before telemetry and `requireUser()`), covering `/api/*` and `/oauth/*`. Verify with a middleware test: one record per request with method, path, status, duration, request id and environment; a 401 request writes one record with the auth failure reason; a route that throws writes one record with status 500 and the response is unchanged.
- [x] 2.3 In `auth/clerk.ts`, set `user.id` on success and the failure reason on failure, replacing the `console.warn`. Verify with the auth tests: the authenticated record carries the user id, and nothing is printed to the console.
- [x] 2.4 Redaction test: build a record whose fields hold a gateway-token-shaped string, a `Bearer …` value, a JWT and an email, under production options. Verify none of the secrets appear in the output and the email is masked (spec: Secrets never logged).
- [x] 2.5 Update AGENTS.md: add a "Logging" subsection under Backend Subsystems (one record per request in Workers Logs, configured from `ENVIRONMENT`, logger passed explicitly, no `evlog/ai`, no secrets or content). Verify it matches the code.

## 3. Chat request fields

- [x] 3.1 Change `loadMcpTools` (`mcp/index.ts`) to return per-server outcomes (`loaded`, `skipped` with reason: timeout, error, not connected, no credential) instead of `console.error`. Have `raw-loader.ts` report tools skipped for invalid definitions the same way. Verify with the MCP tests: a timed-out server is reported as skipped with reason timeout, and the others as loaded.
- [x] 3.2 In `routes/chat.ts`, set `chat` (id, model, effort), the MCP outcomes, and in the outer stream's `onEnd`, the save outcome and `metadata.usage` on the record. Replace the MCP-loading and save-failure `console.error` calls, and record a failed follow-up call as a warning. Verify with `routes/chat.test.ts`: the record's usage equals the saved `metadata.usage` (cost null for an unpriced model), a failed save sets level error, and no message text is in the record.
- [x] 3.3 Pass the request logger to `createGuardrails`. Record the tier, blocked categories and moderation skipped or failed-open events, replacing the `console.*` calls in `guardrails/middleware.ts`, `simple.ts` and `local.ts`. Verify with the guardrail tests: a blocked input records `INJECTION` while the reply still doesn't name it, and a moderation HTTP error records a warning and the request proceeds.
- [x] 3.4 Add an optional `log` to the MCP credential context. In `oauth/tokens.ts`, record token refreshes and drops (undecryptable, refresh refused), replacing the `console.warn`. Verify with the token tests: an undecryptable row records a drop with that reason.
- [x] 3.5 Move the remaining in-request `console.*` calls (`ai/ollama.ts` discovery failure, `routes/connections.ts` status failure) to record fields. Verify `grep -rn "console\." packages/backend/src --include=*.ts` shows only test files and `skills/discovery.ts`.

## 4. Workflow step records

- [x] 4.1 In `workflows/bug-report.ts`, create a logger inside each `step.do` with `loggerOptions(this.env)`. Set instance id, step, outcome, duration, starter user id and chat id, and write the record in a `finally` inside the step. Verify with `workflows/bug-report.test.ts`: a step that fails once and then succeeds writes two records with the same instance id, and no record contains the log or draft text.
- [x] 4.2 Update AGENTS.md "Bug-report workflow" with the per-step records. Verify it matches the code.

## 5. Deployment config

- [x] 5.1 Confirm the current Wrangler key for disabling invocation logs, and add it to `wrangler.jsonc` `observability`, with observability still enabled. Verify `pnpm build` succeeds and the dry-run output has no config warnings. Record the confirmed key in design.md's Open Questions.

## 6. Integration check

- [x] 6.1 Under `pnpm dev`, send a chat turn with the issue tracker stopped. Verify one pretty-printed record shows `issue-tracker` as skipped, plus the chat usage and the save outcome.
- [x] 6.2 Deploy with invocation logs still on (task 5.1's change held back), send a chat turn and start one bug report. In Workers Logs, verify each request has one JSON record whose fields can be queried (e.g. filter by `chat.id`), with no secret or message text, and each workflow step has its record. Then deploy 5.1, and verify the invocation log entries stop and the records continue.

## Workflow follow-up

- Archive the change once it ships, so `openspec/specs/request-logging/spec.md` is created and the `deployment` requirement is updated.

## Course checkpoints

Rebuilt with `responsive-chat-feedback` and `telemetry-coverage` (see that change's tasks for the method and backups).
- 11 (Observability): evlog and Hono `^4.13.26`, `logging.ts`, `requestLogging` on `/api/*` with the quiet `onError`, the `log` variable, Clerk, Ollama and model-list fields, `chat.{id,model,effort}`, `followups.error`, and invocation logs off. Telemetry coverage lands here too: the shared `runtimeContext` and `telemetry` for the follow-up call, the second flush, and `flushTelemetry` tests.
- 13 (MCP): `mcp.{loaded,skipped,skippedTools}` and load outcomes, plus the connections warning.
- 16 (Durable workflows): `loggedStep` records, and the draft traced to the originating chat's session (`telemetryId` from `resolveDraftModel`).
- 17 (Guardrails): `guardrail.*` fields.
- 19 (Infra & security): `/oauth/*` logging, `chat.saved`/`saveError`/`aborted`, `issueTracker.tokens` and `CredentialContext.log`.
- 20 (Cost and budget): `usage` on the record.
- Lockfiles: 05 to 10 keep their own (Hono 4.12.31). From 11, each is derived from `main`'s with `pnpm install --lockfile-only`, so only evlog and Hono differ from the previous tags.
