# Design

## Context

See proposal.md (Why). Facts that shape the approach:

- **The UI already handles reasoning.** `routes/c.$chatId.tsx` renders every part through `useChat`, and `Reasoning` (`components/ai-elements/reasoning.tsx`) already renders `reasoning` parts as a `Trace`. The frontend has nothing to show during the gaps; it doesn't lack a component.
- **Nothing to render while `submitted`.** Until the first chunk arrives, `useChat` has no assistant message, so the message list ends at the user's bubble. The server's work before the model starts (settings, `claimChat`, `loadMcpTools`, `isConnected`, guardrail `transformParams`) all happens before the Response exists.
- **Thinking settings.**
  - `providers.ts` `anthropicEffort` sends `thinking: { type: "adaptive" }` without `display`. Sonnet 5.5 and Haiku 5.5 default to `display: "omitted"`, so thinking blocks stream with empty text.
  - It sends `{ type: "disabled" }` for `off`. Sonnet 5.5 rejects that (the provider types say `canBeDisabled: false`, modes `adaptive` and `between-tools`). Haiku 5.5 accepts it up to high effort.
  - GPT-6 Luna has no `reasoningSummary` and `sendReasoning` is unset.
  - `@ai-sdk/anthropic` 4.0.115 accepts `thinking.display: "omitted" | "summarized" | "updates"` and `{ type: "between_tools" }`. `@ai-sdk/openai` 4.0.130 accepts `reasoningSummary`.
- **Saving.**
  - `chats/store.ts` `saveChat` replaces the whole conversation: an upsert per `seq`, then `DELETE … seq >= n`. The last save wins.
  - The route keeps streaming after a disconnect (`consumeSseStream` plus `waitUntil`) and saves in the `onEnd` of `createUIMessageStream`.
  - `ai` 7.1.1's `onEnd` reports `isAborted` along with the messages so far.
- **Disconnect detection.** `wrangler.jsonc` has `compatibility_date: 2026-07-21`. `request.signal` fires on client disconnect only from `2026-11-17`, or earlier with the `enable_request_signal` flag.

## Goals / Non-Goals

**Goals:**
- The conversation always shows *something* within one frame of pressing Enter, and never goes blank mid-reply.
- Thinking traces appear for every catalogued model that thinks.
- What a user saw when they stopped is exactly what's saved, with no lost turns.

**Non-Goals:**
- Server-side progress events, such as streaming "Connecting tools…" before the Response exists. This needs the stream to start before MCP loading, which moves the 400/404 checks. It's the follow-up candidate if the client-side row isn't enough.
- Thinking display for uncatalogued or custom models. Their provider and settings are unknown.
- Resuming a stopped reply ("Continue generating").

## Decisions

### D1. The progress row is derived on the client from `status` and the parts
The row is derived, not sent by the server, using `deriveProgress(status, lastMessage)`:

```
status = submitted                           -> "Thinking…"
status = streaming, last msg is user         -> "Thinking…"
status = streaming, assistant msg has no
   visible part yet (only step-start/data-*) -> "Thinking…"
status = streaming, last assistant part is:
   reasoning|text with state "streaming"     -> (none, content is visibly moving)
   tool part in input-* / input-available    -> "Running <toolName>…"
   tool part in approval-requested           -> (none, waiting on the user)
   anything else (tool output, step-start,   -> "Working…"
   finished reasoning/text before next step)
status = ready | error                       -> (none)
```

- It's built from `Trace` + `TraceLine status="running"` (shimmer, already respects `motion-reduce`). It goes inside a `role="status" aria-live="polite"` wrapper that is always mounted, so changes are announced.
- It's a sibling after the last message inside `ConversationContent`, so the scroller's anchoring keeps it in view.
- Alternative: transient `data-status` parts from the server. Rejected for now: they need the stream to exist earlier (see the Non-Goals), and the client already knows everything the row shows.
- Gap noted: after the answer's text finishes, the follow-up call keeps `status` at `streaming`. The last part is then finished text, so the rule says "Working…". That's wrong: the answer is complete. Rule: when the last part is finished `text` and no tool call came after it, show nothing. If the model *does* take another step, its reasoning or tool part appears quickly.

### D2. Reasoning with empty text renders as a plain line
`Reasoning` gets a branch: when `children` is an empty string, render only the `TraceLine` (brain icon, "Thinking"/"Thought for Ns"), with no `TraceCollapsible`. This matches shadcn's `ThinkingTrace` pattern. It covers stored messages from before this change and any provider that still omits the text.

### D3. Thinking settings per model, in the catalog
- `anthropicEffort` takes the model's `off` strategy:
  - Thinking on: `{ thinking: { type: "adaptive", display: "summarized" }, effort }`.
  - Sonnet 5.5 off: `{ thinking: { type: "between_tools" } }`. Between-tool updates still show up as reasoning parts, so the D2 line covers them.
  - Haiku 5.5 off: `{ thinking: { type: "disabled" } }`.
  - Implementation: a `thinkingOff: "disabled" | "between_tools"` field on the two Anthropic entries, passed into `anthropicEffort`.
- GPT-6 Luna: `options` adds `reasoningSummary: "auto"`, and the entry sets `sendReasoning: true`. Remove the comment "Reasoning isn't streamed to the UI".
- `display: "updates"` (progress notes between tool calls) was considered and rejected. It hides the reasoning itself, and it needs a beta header.

### D4. Stop aborts on the server, and the partial reply is saved
- Frontend:
  - `stop` from `useChat` goes to `PromptInputSubmit onStop`.
  - A stopped assistant message is marked locally (a `Set` of message ids stopped in this page session) and gets a "Stopped" `TraceLine` under it.
  - Suggestions are suppressed for it: the server sends none on abort anyway.
- Backend:
  - Add the `enable_request_signal` compatibility flag. This is smaller than moving the compatibility date, which would also switch on the new module registry and other defaults.
  - Pass `abortSignal: c.req.raw.signal` to `streamText`, and to `generateFollowups` so an abort during the follow-up call stops it too.
  - In `execute`, wrap `await result.responseMessages` / `result.steps`: on abort, skip the follow-ups and `sendUsage`, then return.
  - **Usage on abort (settled during implementation):** `onAbort` reports only *finished* steps, and the cut-off step never reports its usage. A stopped reply therefore carries no `metadata.usage`. The cost meter leaves that turn out rather than show a number that looks exact but isn't, and the gateway logs keep the true cost.
  - **Cleanup:** `streamText` ends with `onAbort`, not `onEnd`, on an abort. `closeMcp()` and `flushTelemetry()` run through one `cleanup()` called from both.
  - **Abort while tools load:** the signal is already aborted when the model call would start. The route then skips the model, saves the conversation as the user left it and answers 499.
  - **The saved partial can run slightly past the screen (accepted 2026-12-14):** the server saves what it generated before its signal fired, including chunks still in flight to the page, so a chat reopened right after a stop can show a line or two more than the page did. The server can't know what reached the page, and sending the page's copy back would need another endpoint. The next message corrects it, because its request carries the page's copy and the newest request wins.
  - **Stopped during a tool call (found during implementation):** `convertToModelMessages` sends a call that has input but no output as a `tool-call` with no result, which providers refuse on the next turn. On abort, unfinished tool parts become `output-error` ("Stopped by the user."), which converts to an error tool result. Both the server's save and the client's copy after Stop do this.
  - **Stopped before any output:** the reply holds only `step-start`/data parts, so it's dropped from the save and the conversation ends at the user's message.
  - `onEnd` saves as today. With `isAborted`, `messages` holds the partial reply, and the title falls back to `fallbackTitle`.
  - Keep `consumeSseStream`: it's still what drives the stream to `onEnd` after the client leaves. Abort now ends it quickly instead of running to completion.
- Alternative: keep generating in the background and lock the input until the save lands. Rejected (user decision): Stop wouldn't stop, and it would still need the guard below.

### D5. Newest request wins when saving
- Migration `0004_chat_request_seq.sql` adds `request_seq INTEGER NOT NULL DEFAULT 0` and `saved_seq INTEGER NOT NULL DEFAULT 0` to `chats`.
- `claimChat` bumps and returns `request_seq` (`UPDATE … SET request_seq = request_seq + 1 … RETURNING request_seq`) and keeps its owner check.
- `saveChat(db, id, { messages, title, seq })` runs one batch in which every statement is conditioned on `(SELECT saved_seq FROM chats WHERE id = ?) < seq`:
  - The upserts become `INSERT … SELECT … WHERE <cond>`.
  - The `DELETE` adds `AND <cond>`.
  - The final `UPDATE chats SET saved_seq = ?, title = COALESCE(title, ?), updated_at = ?` runs `WHERE id = ? AND saved_seq < ?`.
  - D1 runs a batch as one transaction in order, so a stale save writes nothing.
- Why it's safe to drop a stale save: the later request was built from the client's messages, which include everything the earlier request streamed to that client. The one thing lost is output generated after the client stopped listening, and that's the intent.
- This also closes an existing race. After a confirmation, `useChat` resends as soon as it sees `finish`, which can be before the paused request's `onEnd` save lands.
- Alternative: compare message counts. Rejected: a confirmation continuation has the same count as the paused version it replaces, so the paused save could still win.
- Alternative: a `revision` that must be unchanged. Rejected: in the confirmation race it drops the *newer* save.

## Risks / Trade-offs

- **[Closing the tab now loses the rest of the answer]** Most chat apps behave this way, and it's what the user chose. → Mitigation: the stopped/partial reply is saved and visible on reopen, so nothing is silently missing.
- **[`display: "summarized"` reveals more about the model's reasoning]** It's a summary, not the raw chain of thought, and the guardrail middleware leaves reasoning parts alone (only `text-delta` is checked). → Accepted. Revisit if the guardrail spec grows to cover reasoning.
- **[Gateway cache keys change]** New provider options change request bodies, so existing AI Gateway cache entries for these models miss once. → No action needed.
- **[The progress rule misreads a provider's part ordering]** → Unit-test `deriveProgress` with fixtures for each state in the D1 table, including approval-requested and the follow-up window.
- **[The `request_seq` bump adds a D1 write per request]** `claimChat` already writes (`INSERT OR IGNORE`). This makes it an update and costs one round trip at most.

## Migration Plan

1. Apply `0004_chat_request_seq.sql` locally and in production before deploying the Worker. The defaults of 0 mean existing chats save normally on their next request.
2. Deploy. To roll back, redeploy the previous Worker. The extra columns are ignored by the old code.
3. Archive `user-gateway-models` before archiving this change. Both touch the chat-api reasoning area, and this change's deltas are ADDED requirements, so either order merges, but the main specs read cleanly with that one first.

