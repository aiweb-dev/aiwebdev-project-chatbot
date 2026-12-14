# Proposal

## Why

After the user sends a prompt, the chat looks frozen. Nothing appears in the conversation until the first part streams back, and the server does a lot before then: it loads settings, claims the chat, loads three MCP servers and runs the guardrail check, and then the model has to start. The same blank gap comes back between agent steps. The hosted thinking models also show no thinking trace, even though the UI already renders `reasoning` parts:
- Claude Sonnet 5.5 and Haiku 5.5 default to `display: "omitted"`, so their thinking blocks arrive with empty text.
- GPT-6 Luna returns no reasoning summary unless asked for one.

There's also a bug on the same path: choosing "Thinking off" for Claude Sonnet 5.5 sends `thinking: { type: "disabled" }`, which that model rejects with a 400.

## What Changes

- **Response progress indicator**: while a reply is in flight and nothing new is visible, the conversation shows a live row under the last message. It reads "Thinking…" before the first part arrives, "Running <tool>…" while a tool runs, and "Working…" between steps. It disappears as soon as new reasoning or text streams, and it is announced to screen readers.
- **Readable reasoning from hosted thinking models**:
  - Anthropic models with thinking on request `display: "summarized"`, so their traces have text.
  - GPT-6 Luna requests a reasoning summary, and its reasoning parts are streamed to the client.
  - A reasoning part whose text stays empty renders as a plain "Thinking"/"Thought" line, not as an empty collapsible.
- **Thinking off works on every model that offers it**: Claude Sonnet 5.5 maps `off` to `thinking: { type: "between_tools" }`, because it can't disable thinking. Haiku 5.5 keeps `disabled`.
- **Stop button**: while a reply is in flight, the submit button stops it. Stop, like any client disconnect, now **aborts generation on the server** and saves the reply as far as it got.
  - **Behavior change**: today the server keeps generating after the client leaves and saves the full answer. That causes a race: the late save can land after the user's next turn and erase it, because a save replaces the whole conversation.
  - Saves become conditional, so an older request's save can never overwrite a newer turn.

Out of scope, kept for a follow-up change:
- Message actions (copy, retry, edit).
- Compact Trace-style tool rows that group reasoning and tools.
- Starter suggestions in the empty state.
- Source lists.
- A context-window meter.
- Server-side status updates during the server's work before the model starts (e.g. "Connecting tools…").

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-ui`:
  - "Conversation controls" gains the stop action.
  - New requirements cover the response progress indicator and reasoning parts with empty text.
- `chat-api`: new requirements make hosted thinking models stream readable reasoning and make `off` valid on every model that offers it.
- `chat-persistence`: a new requirement saves interrupted replies as they stood, and never lets their save overwrite a later turn.

## Impact

- **Frontend**:
  - `routes/c.$chatId.tsx`: the progress row, wiring `stop` to `PromptInputSubmit`, and the stopped notice.
  - `components/ai-elements/reasoning.tsx`: handling reasoning parts with empty text.
  - Possibly a small `components/ai-elements/pending-indicator.tsx` built on `Trace`/`TraceLine`.
- **Backend**:
  - `providers.ts`: `anthropicEffort` adds `display` and gets per-model handling of `off`. The GPT-6 Luna entry gains `reasoningSummary` and `sendReasoning`.
  - `routes/chat.ts`: passes the request's abort signal to the model call, skips follow-ups on abort, and saves the partial reply.
  - `chats/store.ts`: conditional save.
  - `wrangler.jsonc`: adds the `enable_request_signal` compatibility flag (the compatibility date predates it becoming the default).
  - Possibly a D1 migration for a revision column.
- **Cost**: summarized thinking is billed the same as omitted thinking, and OpenAI reasoning tokens are already billed as output. Stopping now also stops billing for tokens nobody reads.
- **Ordering**: written against the main specs plus `user-gateway-models` (36/38 done), which changes the same files and the chat-api reasoning requirement. Archive that change first.
