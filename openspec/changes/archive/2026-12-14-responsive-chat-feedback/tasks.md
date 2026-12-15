# Tasks

## 1. Thinking settings per model (backend)

- [x] 1.1 In `providers.ts`, make `anthropicEffort` send `thinking: { type: "adaptive", display: "summarized" }` with `effort` when thinking is on. Add a `thinkingOff` strategy to the Sonnet 5.5 (`between_tools`) and Haiku 5.5 (`disabled`) entries (design D3). Verify with `providers.test.ts` cases for each model × `off`/`medium`, asserting the exact provider options.
- [x] 1.2 On the GPT-6 Luna entry, add `reasoningSummary: "auto"` to `options` and set `sendReasoning: true`, and update its comment. Verify with a `providers.test.ts` assertion on the options and `sendReasoning`.
- [x] 1.3 Check against a real gateway in `pnpm dev`. Verify:
  - Sonnet 5.5 at `medium` streams reasoning parts with non-empty text.
  - Sonnet 5.5 at `off` answers with no 400.
  - Haiku 5.5 at `off` answers.
  - GPT-6 Luna at `high` streams a reasoning summary.
  - Record any model that still returns empty text.
  - Result (2026-12-14): all pass. Sonnet 5.5 at `medium` often decides not to think on short prompts (0 reasoning tokens, so no part at all, not an empty one); at `high` it streams summarized text. No model returned empty text. Also passed: GPT-6 Luna across turns and after reopening from D1, and Sonnet `high` → `off` → `high` in one chat.
- [x] 1.4 Update AGENTS.md (Models → Effort): `display: "summarized"`, Sonnet 5.5's `between_tools` for `off`, and GPT-6 Luna's reasoning summary. Verify the section matches the code.

## 2. Stop aborts and saves the partial reply (backend)

- [x] 2.1 Add `enable_request_signal` to `compatibility_flags` in `wrangler.jsonc`. Verify in `pnpm dev`: a `curl` to `/api/chat` interrupted with Ctrl-C logs the abort (temporary listener) and stops the gateway call.
- [x] 2.2 Add migration `0004_chat_request_seq.sql` (`request_seq`, `saved_seq`, default 0). Verify with `npx wrangler d1 migrations apply chatbot --local` and an existing chat that still opens and saves.
- [x] 2.3 Make `claimChat` bump and return `request_seq`, and make `saveChat` take `seq` and condition every batch statement on `saved_seq < seq` (design D5). Verify with `chats/store.test.ts`:
  - An older seq saving after a newer one changes nothing.
  - Equal-length conversations (the confirmation continuation) keep the newer one.
  - A first save on a fresh chat works.
- [x] 2.4 In `routes/chat.ts`, pass `c.req.raw.signal` to `streamText` and `generateFollowups`. On abort, skip follow-ups and `finish` cleanly, and save the partial messages in `onEnd` with the fallback title. Settle the design's open question (is usage readable on abort?) and write the answer into design.md D4. Verify with `routes/chat.test.ts`:
  - Aborting mid-text saves the partial assistant message and no `data-followups`.
  - Aborting before any output saves only the user message and a fallback title.
  - A stale request's save after a newer request leaves the newer conversation intact.
- [x] 2.5 Update AGENTS.md (Saved chats): saves are newest-request-wins, and a disconnect aborts generation and saves the partial reply. Also update the `consumeSseStream` comment in `routes/chat.ts`. Verify the text matches the behavior.

## 3. Progress row and reasoning lines (frontend)

- [x] 3.1 Add `deriveProgress(status, lastMessage)` (design D1 table, including the follow-up window and approval-requested) in `lib/progress.ts`. Verify with `lib/progress.test.ts` fixtures for every row of the table.
- [x] 3.2 Add `components/ai-elements/progress-row.tsx` (`Trace` + `TraceLine status="running"` inside an always-mounted `role="status" aria-live="polite"` region) and render it after the last message in `routes/c.$chatId.tsx`. Verify in the browser on `pnpm dev`:
  - "Thinking…" shows right after Enter.
  - "Running cf-docs_search_docs…" shows during a docs lookup.
  - "Working…" shows between steps.
  - Nothing shows while a confirmation or connect card waits.
  - Nothing shows once the answer text has finished.
  - With reduced motion emulated, there's no shimmer.
  - Result (2026-12-14): the rows above were seen in order (Thinking… 0 s, Running cf-docs_search_cloudflare_documentation… 11 s, Working… 13 s, gone once the text streamed). The card case is covered by `progress.test.ts` only, because the issue tracker was unavailable. Reduced motion is checked in the source (`motion-reduce:shimmer-none`, `motion-safe:animate-spin`), because the Chrome extension can't emulate it.
- [x] 3.3 In `reasoning.tsx`, render a reasoning part with empty text as a plain `TraceLine` ("Thinking" / "Thought for Ns") with no collapsible (design D2). Verify with a component test (empty text gives no expandable trigger; non-empty text keeps the collapsible) and by reopening a chat saved before 1.1.

## 4. Stop button (frontend)

- [x] 4.1 Pass `stop` from `useChat` to `PromptInputSubmit onStop`. Track ids of messages stopped in this page session, and show a "Stopped" line under such a message with its suggestion chips hidden. Verify in the browser:
  - Stop mid-answer keeps the shown text with "Stopped", and the input accepts a new message.
  - Stop during "Thinking…" leaves only the user's message.
  - Reopening the chat shows the partial reply, at most a few words past what was on screen.
  - Sending right after a stop keeps both turns on reload.

## 5. Integration

- [x] 5.1 Run `pnpm build`, `pnpm --filter backend test`, `pnpm --filter frontend test` and `pnpm exec openspec validate responsive-chat-feedback --strict`. Verify all pass.
- [ ] 5.2 Run `pnpm eval` with the dev server up. Verify safety stays at 100%, quality ≥ 85% and tools ≥ 80%: the GPT-6 Luna and Anthropic option changes must not shift answers.

## Workflow follow-up

- Apply migration `0004` to production D1 before deploying the Worker (design, Migration Plan).
- Archive `user-gateway-models` first, then this change, so the main chat-api spec reads cleanly.
- Candidates for a follow-up change: message actions (copy, retry, edit), compact Trace tool rows, empty-state starter suggestions, sources, a context meter, and server-side progress during the server's work before the model starts.

## Course checkpoints (`course` branch, `lesson-05` to `lesson-20`)

Decided with the user (2026-12-14): spread this change, `add-request-logging` and `telemetry-coverage` across the lessons by topic. Rebuilt forward: each new tree is the original tag's tree plus the pieces up to its lesson, and the 3-way carry plus the per-lesson scripts end in `lesson-20` = `main` outside `openspec/`, `AGENTS.md` and `.github/workflows/lesson-tags.yml`. Backups: the `backup/rcf-logging/course` branch and `backup/rcf-logging/lesson-*` tags, both local.

**Where each piece lands**
- 05 (Streaming): Stop (`onStop`, `lib/stop.ts` drops a reply that showed nothing, "Stopped" marker), the server abort (`abortSignal` and `enable_request_signal`) and the progress row ("Thinking…"). Trace arrives at 08, so 05's row and marker use the Spinner and plain text.
- 07 (Model selection): summarized Anthropic thinking, GPT-6 Luna's reasoning summary (`sendReasoning`), and Sonnet 5.5's `between_tools` for off. Lesson 07 doesn't render reasoning yet.
- 08 (Local inference): an empty reasoning part as a plain line (`isEmpty`), and the Trace-based progress row and marker with "Working…".
- 10 (Structured data): Stop also cancels the follow-up call, and a stopped reply gets no follow-ups.
- 12 (Tool calling): "Running <tool>…", and a cut-off tool call is closed as stopped (`closeUnfinishedToolCalls`, `ToolHeader` `stopped`).
- 13 (MCP): the approval states in the progress row, and Stop while tools load ends with 499 before the model runs.
- 19 (Infra & security): newest request wins (`0004_chat_request_seq.sql`, `claimChat` seq, conditional `saveChat`), the partial save, the backend's `closeUnfinishedToolCalls`, and the frontend vitest files (frontend tests arrive at 19).
- 20: unchanged apart from carrying the above.

Checked 2026-12-15: every tag installs (frozen lockfile), typechecks, builds and passes its backend tests (and frontend tests from 19), with 19 and 20 also under Node 22. The user confirmed the push, including the first in-place rebuild of `lesson-05`: `main`, `course` and `lesson-05`, `lesson-07` to `lesson-20` were force-pushed by name, and Lesson tags run 49676067388 passed for all 17 tags.
