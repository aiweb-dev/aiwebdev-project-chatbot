# Proposal

## Why

Langfuse doesn't show every model call behind a message. The follow-up call (`structured/followups.ts`) runs after the chat's flush and carries no runtime context. Its span has no session, user or function id, and nothing waits for its export, so it may never arrive. As a result, a message's cost in Langfuse doesn't match `metadata.usage`, which counts the follow-ups. The bug-report workflow's `draft` call is traced unreliably or not at all, because telemetry is only set up by the `/api/*` middleware and the workflow never flushes. The telemetry spec has also fallen behind: it still describes anonymous requests without a Cloudflare Access JWT, and it uses model ids without their provider prefix.

## What Changes

- The follow-up call carries the same telemetry context as the chat turn (session, user, model, effort, prompt version, function id). Its spans are flushed after the outer message stream ends, so they arrive with the rest of the message.
- The bug-report workflow's `draft` step sets up telemetry from its own bindings, traces the draft call with the starter's user id and the originating chat id as session, and flushes before the step returns.
- The spec's stale scenarios are corrected: every request is signed in (Clerk), and model ids are written with their provider prefix (`openai/gpt-6-luna`, `ollama/gemma4:12b`).
- A spike checks whether Langfuse's own `LangfuseSpanProcessor` (with `exportMode: "immediate"`, without `NodeSDK`) can replace the hand-written `LangfuseFetchExporter` on Workers. It is adopted only if behavior is unchanged.
- No change to how gateway OTel export is used: it stays unused. The design records why.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `telemetry`: "Flush after stream end" also covers calls that run after the answer (follow-ups). "Sessions and users" drops the anonymous scenario. "Function naming per model" uses prefixed model ids. New requirements: post-answer calls share the turn's telemetry context, and the bug-report workflow's draft call is traced and flushed.

## Impact

- **Backend**:
  - `structured/followups.ts`: accepts and passes `runtimeContext` and `telemetry`.
  - `routes/chat.ts`: passes the turn's context to the follow-up call, and flushes telemetry in the outer `createUIMessageStream` `onEnd` (via `waitUntil`).
  - `workflows/bug-report.ts`, `workflows/bug-draft.ts`: initialize telemetry, pass context, flush in the `draft` step.
  - `telemetry.ts`: possibly replaced exporter (spike outcome only).
- **Dependencies**: `@langfuse/otel` only if the spike is adopted.
- **Langfuse**: per-message traces gain the follow-up generation; bug drafts appear under the originating chat session.
