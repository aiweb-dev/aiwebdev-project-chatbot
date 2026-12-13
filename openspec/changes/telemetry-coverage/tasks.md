# Tasks

## 1. Follow-up calls carry the turn's context

- [ ] 1.1 Give `generateFollowups` (`structured/followups.ts`) optional `runtimeContext` and `telemetry` arguments passed through to `generateText`. Verify with `structured/followups.test.ts`: the arguments reach the model call when given, and are absent when omitted.
- [ ] 1.2 In `routes/chat.ts`, build the turn's `runtimeContext` and `telemetry` once, pass the same objects to `streamText` and `generateFollowups`, and call `waitUntil(flushTelemetry())` at the end of the outer `createUIMessageStream` `onEnd` (keep the `streamText` `onEnd` flush). Verify with `routes/chat.test.ts`: the follow-up call receives the chat's session, user, model and effort, and telemetry is flushed after the follow-ups and the save.
- [ ] 1.3 Update AGENTS.md "Telemetry": flush happens after the answer and again after the message finishes, and follow-up calls share the turn's context. Verify the section matches the code.

## 2. Bug-report draft traced

- [ ] 2.1 Give `draftBugReport` (`workflows/bug-draft.ts`) optional `runtimeContext` and `telemetry` arguments passed through to `generateText`. Verify with `workflows/bug-draft.test.ts`.
- [ ] 2.2 In the `draft` step of `workflows/bug-report.ts`, call `initTelemetry(this.env)`, pass `userId`, `sessionId` (= `chatId` when present), `model` and `effort` as runtime context with the model's telemetry id as `functionId`, and await `flushTelemetry()` before returning the draft. Verify with `workflows/bug-report.test.ts`: the draft call gets the context, the flush is awaited inside the step, and a rejected export still returns the draft.
- [ ] 2.3 Update AGENTS.md "Bug-report workflow" with the draft's tracing (session = originating chat). Verify the section matches the code.

## 3. Spec cleanup check

- [ ] 3.1 Confirm `telemetry.test.ts` still passes and covers `enrichSpan` with no `sessionId` (user only), matching the revised "Sessions and users" scenario. Add the case if missing. Verify with `pnpm --filter backend test`.

## 4. Exporter spike (design: "Hand-written exporter vs LangfuseSpanProcessor")

- [ ] 4.1 On a scratch branch, replace `LangfuseFetchExporter` with `LangfuseSpanProcessor({ exportMode: "immediate" })` on the existing `BasicTracerProvider` (no `NodeSDK`). Run `pnpm build`, then send a chat turn under `pnpm dev` and on a deployed preview. Done when design.md records the outcome against the adoption criteria (no new compatibility flags, `forceFlush` resolves in `waitUntil`, Langfuse traces keep names, session, user, metadata and token usage).
- [ ] 4.2 If adopted: land the swap, remove the hand-written exporter, and update AGENTS.md "Telemetry" (drop the "instead of Node `http`" wording, which is no longer accurate: `node:http` is fetch-backed under `nodejs_compat`). If not: keep the exporter and fix only that AGENTS.md wording. Verify `pnpm --filter backend test` passes and AGENTS.md matches the code.

## 5. Integration check

- [ ] 5.1 With Langfuse keys set, send two messages in one chat under `pnpm dev` and start one bug report. Verify in Langfuse: each message's session holds both the answer and follow-up generations with user and model attributes, and the bug draft generation appears in the same session.

## Workflow follow-up

- Archive the change once it ships, so `openspec/specs/telemetry/spec.md` picks up the revised requirements.
