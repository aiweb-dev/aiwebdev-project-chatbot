# Design

## Context

Telemetry today (`telemetry.ts`): `registerTelemetry(new OpenTelemetry({ tracer, enrichSpan }))` from `@ai-sdk/otel`, a `BasicTracerProvider` with a `SimpleSpanProcessor`, and a hand-written `LangfuseFetchExporter` posting OTLP/JSON to Langfuse. `initTelemetry` runs lazily in the `/api/*` middleware. The chat route passes `runtimeContext` plus `telemetry.includeRuntimeContext`, `enrichSpan` maps them to `langfuse.*` attributes, and `streamText`'s `onEnd` flushes via `waitUntil`.

The gaps (see proposal.md - Why) come from two places:

```
chat.ts
  streamText ............ onEnd --> flushTelemetry()      (1) flush happens here
  outer createUIMessageStream
    onEnd: generateFollowups()                             (2) runs later, no context,
           save to D1                                          export not awaited
BugReportWorkflow (separate entrypoint)
  step "draft": generateText()                             (3) no initTelemetry,
                                                               no context, no flush
```

## Goals / Non-Goals

**Goals:**
- Every model call behind a message, and the bug draft, reaches Langfuse with session and user attributes.
- Telemetry failures never affect answers or workflow steps.

**Non-Goals:**
- Tracing the guardrail moderation call (`guardrails/simple.ts`, a raw `fetch`). It is a gateway call outside the AI SDK; a manual span can come later.
- Langfuse prompt management or prompt linking: the system prompt stays in code, versioned by `SYSTEM_PROMPT_VERSION`.
- Using AI Gateway's OTel export (see Decisions).

## Decisions

### Keep in-process AI SDK telemetry; don't use AI Gateway OTel export
AI Gateway can export OTel spans to any OTLP backend, Langfuse included. It is configured per gateway, in that gateway's dashboard. Here every user brings their own gateway, in their own Cloudflare account, so feeding the app's Langfuse would mean each user storing the app's Langfuse secret. It would also miss Ollama calls (they never touch the gateway), tool and MCP calls, agent steps and guardrail decisions. It emits one flat span per LLM call, joins app traces only through custom `cf-aig-otel-trace-id`/`cf-aig-otel-parent-span-id` headers (not `traceparent`), and its documented attribute names (`gen_ai.prompt_json`, `gen_ai.completion_json`) may not map to Langfuse input and output. Its one advantage, seeing raw-`fetch` calls like moderation, doesn't outweigh that. A user who wants traces in their own backend can still enable it on their gateway.

### Follow-ups: pass the turn's context, flush in the outer `onEnd`
`generateFollowups` gets optional `runtimeContext` and `telemetry` arguments; the chat route builds both once and passes the same objects to `streamText` and `generateFollowups`. The outer `createUIMessageStream` `onEnd` (after follow-ups and the D1 save) calls `waitUntil(flushTelemetry())`. The `streamText` `onEnd` flush stays: it gets the answer's spans out early, and flushing twice is cheap because `forceFlush` only awaits exports still pending.

Alternative considered: one flush only, in the outer `onEnd`. Simpler, but if the outer `onEnd` throws or the follow-up call hangs, the answer's spans would also be late or lost.

### Workflow draft: initialize, pass context, flush inside the step
`initTelemetry(this.env)` is idempotent per isolate, so calling it at the start of the `draft` step is safe whether or not the isolate already served `/api` requests. `draftBugReport` gets `runtimeContext` (`userId`, `sessionId` = `chatId` when present, `model`, `effort`) and `telemetry` (`functionId` = the model's telemetry id). The step awaits `flushTelemetry()` (which already swallows errors) before returning its draft, so export happens inside the step's lifetime and a failed export can't fail or retry the step.

Alternative considered: flush outside the step. Rejected: work outside `step.do` re-runs on every workflow replay.

A step retry produces another draft trace; that's accurate, since each attempt is a real billed call.

### Hand-written exporter vs `LangfuseSpanProcessor`: spike, adopt only if equivalent
The AI SDK Langfuse guide uses `NodeSDK` + `LangfuseSpanProcessor` + `LangfuseVercelAiSdkIntegration`. Transport is not the blocker on Workers: with `nodejs_compat` and a compatibility date after 2025-08-15, `node:http` client methods are enabled and implemented on top of `fetch` (handler-scope only, stub `Agent`, timeouts undocumented). Still:
- `NodeSDK` brings resource detectors and auto-instrumentation that read process and host details; their behavior on Workers is unverified and the app gains nothing from them. It stays out either way.
- `@langfuse/vercel-ai-sdk` declares Node 22+; Workers support isn't documented.

The spike tries `BasicTracerProvider` + `LangfuseSpanProcessor({ exportMode: "immediate" })` (and optionally `LangfuseVercelAiSdkIntegration` in place of `@ai-sdk/otel` + `enrichSpan`) under `wrangler dev` and deployed. Adopt only if: it bundles without new compatibility flags, `forceFlush` resolves inside `waitUntil`, and the resulting Langfuse traces keep the same names, session, user, metadata and token usage. Otherwise keep the current exporter and record why in this file.

## Risks / Trade-offs

- [Follow-up exports still lost if the Worker is cut off before `waitUntil` settles] → same exposure as the answer's spans today; `waitUntil` is the platform's guarantee.
- [Telemetry setup in the workflow adds latency to the draft step] → one OTLP POST per step; small next to the model call.
- [Session id from workflow params could reference a chat the starter doesn't own] → `chatId` comes from the chat route, which already claimed the chat for that user before starting the run.
- [Spike swaps attribute mapping and changes Langfuse trace shape] → adoption criteria above; compare traces side by side before switching.

## Migration Plan

No data migration. Deploy normally; the change only adds spans and attributes. Rollback is a revert. Langfuse dashboards that filter on `functionId` will start counting follow-up and draft generations under the same function ids as the chat answers.

## Spike result (2026-12-14, local only)

`BasicTracerProvider` + `LangfuseSpanProcessor({ exportMode: "immediate" })` (`@langfuse/otel` 6.2.0), on a scratch worktree at HEAD (so without the follow-up/draft tracing from this change):
- `tsc` clean; `pnpm build` (wrangler dry-run) bundles with the existing compatibility flags, none added. **Met.**
- `wrangler dev` chat turn: the Worker answered, no export errors, and the answer's spans reached Langfuse (queried via the v2 observations API) with the same names (`invoke_agent ...`, `step 1`, `chat <model>`), session, user and token usage. `forceFlush` resolving in `waitUntil` was exercised only by the answer flush. **Met locally.**
- Not checked: a deployed Worker (needs a Clerk-valid origin; `workers_dev`/previews are off), and the follow-up and draft traces (they need this change's code on top of the swap).

Decision: keep `LangfuseFetchExporter`. The swap is viable but was not verified on a deployed Worker, and it would add `@langfuse/otel`. Revisit if the hand-written exporter becomes a maintenance burden.
