# chat-ui Specification

## Purpose

The single-page React chat interface that sends messages to the chat API, lets the user pick a model, and renders streamed text, reasoning, tool calls and code execution.

## Requirements

### Requirement: Single chat page
The frontend SHALL serve the chat interface at `/` inside a root layout with a "Team Assistant" header showing the current conversation's title, and SHALL manage all chat state with the AI SDK `useChat` hook posting to `/api/chat`.

#### Scenario: Opening the app
- **WHEN** a signed-in user opens `/`
- **THEN** the chat page is shown with an empty state titled "What can I help you with?"

#### Scenario: Titled conversation
- **WHEN** the first answer of a conversation arrives with a title
- **THEN** the header shows that title

### Requirement: Model picker
The prompt input SHALL include a model selector listing the models returned by `GET /api/models`, grouped by source (gateway models by provider, then local Ollama models), with the user's default model selected initially. Ollama entries SHALL show their size and quantization. The selected model ID SHALL be sent as `model` with each message.

#### Scenario: Production build
- **WHEN** the app runs from a production build
- **THEN** the picker offers exactly the models `/api/models` returned for the user, with no built-in list

#### Scenario: Development build
- **WHEN** the app runs under the Vite dev server
- **THEN** the picker offers the same server-provided list, with no development-only entries

#### Scenario: Gateway and Ollama models
- **WHEN** a user with a gateway connection and a reachable Ollama host opens the picker
- **THEN** it lists the gateway models and, in a separate local group, the installed Ollama models

#### Scenario: Default selection
- **WHEN** a user whose saved default model is `anthropic/claude-sonnet-5-5` opens a new conversation
- **THEN** that model is selected

### Requirement: Message part rendering
Each message SHALL render its parts in order: `text` as formatted markdown, `reasoning` as a collapsible trace, `tool-executeCode` as a code sandbox, other `tool-*` parts and `dynamic-tool` parts as a tool invocation. Unknown part types SHALL render nothing.

#### Scenario: Reasoning while streaming
- **WHEN** a reasoning part is still streaming
- **THEN** the reasoning trace shows as in progress and the final text renders below it

#### Scenario: MCP tool call
- **WHEN** a message contains a `dynamic-tool` part named `cf-docs_search_docs`
- **THEN** a tool invocation shows that namespaced name, its input, and its output

### Requirement: Tool invocation display
A tool invocation SHALL show the tool name, its status, its input, and its output or error text. It SHALL start collapsed and SHALL expand automatically once the tool reaches `output-available` or `output-error`.

#### Scenario: Tool completes
- **WHEN** a tool part moves to `output-available`
- **THEN** the invocation expands to show the output

### Requirement: Code execution display
An `executeCode` tool part SHALL render as a sandbox panel labelled Python or JavaScript, showing the code and, once complete, its stdout and stderr.

#### Scenario: Python execution
- **WHEN** the model runs Python code through `executeCode`
- **THEN** a "Python" sandbox panel shows the code and its output

### Requirement: Conversation controls
The conversation SHALL offer a scroll-to-bottom button and, once there is at least one message, a download button for the conversation. The submit button SHALL reflect the streaming status. While a reply is in flight, the submit button SHALL act as a stop button that ends the reply. A stopped reply SHALL stay on the page as far as it got and SHALL be marked as stopped.

#### Scenario: Download available
- **WHEN** the conversation has messages
- **THEN** a download button is shown

#### Scenario: Stop a reply
- **WHEN** the user presses the stop button while a reply streams
- **THEN** the reply stops growing, keeps the text it already showed with a "Stopped" marker, no suggestion chips appear, and the input accepts a new message

#### Scenario: Stop before anything arrived
- **WHEN** the user presses the stop button while the progress row still reads "Thinking…"
- **THEN** the progress row disappears and the user's message stays, with no reply under it

### Requirement: Suggestion chips
The UI SHALL show the latest answer's follow-up prompts as chips below it. Choosing a chip SHALL send it as the next message.

#### Scenario: Choose a suggestion
- **WHEN** the user clicks a suggestion chip
- **THEN** its text is sent as a new user message and the chips disappear until the next answer

### Requirement: Confirmation card
When a tool call needs the user's confirmation, the UI SHALL show a card with the server's message and approve and cancel actions, and SHALL send the user's answer back so the call can continue.

#### Scenario: Confirm a deletion
- **WHEN** the issue tracker asks to confirm deleting a project
- **THEN** a confirmation card shows its message, and approving it completes the deletion

#### Scenario: Cancel
- **WHEN** the user cancels
- **THEN** the call completes without the action, and the model is told it was cancelled

### Requirement: Workflow card
A bug-report workflow SHALL be shown as a card with its steps (redact, draft, dedupe, approval, file) and their states, the draft once available, possible duplicates, approve/edit/reject actions while waiting, and the filed issue's link or final status.

#### Scenario: Waiting for approval
- **WHEN** the workflow reaches the approval step
- **THEN** the card shows the draft, any duplicates, and the approve, edit and reject actions

#### Scenario: Card survives refresh
- **WHEN** the page is refreshed while the workflow runs
- **THEN** the card for that instance can be restored from its instance id and shows the current state

### Requirement: Cost meter
The header SHALL show the conversation's running token total and estimated cost, updated after each answer.

#### Scenario: Meter after an answer
- **WHEN** an answer finishes
- **THEN** the meter shows the new totals

### Requirement: Effort selector
The prompt input SHALL include a reasoning-effort selector next to the model selector. It SHALL offer only the selected model's effort levels, start at that model's default level, and be hidden for models without effort levels. The chosen level SHALL be sent as `effort` with each message, including automatic resends after a confirmation. It SHALL NOT be saved with the conversation.

#### Scenario: Switching to a model without effort
- **WHEN** the user picks a model that offers no effort levels
- **THEN** the effort selector is hidden and no `effort` is sent

#### Scenario: Resend after confirmation
- **WHEN** the user approves a confirmation card after choosing effort `low`
- **THEN** the automatic resend carries `effort: "low"`

#### Scenario: Reopening a conversation
- **WHEN** the user reopens a saved conversation
- **THEN** the effort selector shows the selected model's default level

### Requirement: Setup prompt without models
When the user has no available models, the chat page SHALL explain that an AI Gateway or Ollama connection is needed, link to the course website's AI settings, and disable sending.

#### Scenario: New learner
- **WHEN** a signed-in user with no gateway connection and no reachable Ollama opens the chat
- **THEN** the page shows the setup message with the AI settings link, and the submit button is disabled

### Requirement: Signed-in chat
The frontend SHALL sign users in with Clerk and SHALL render the chat only for a signed-in user. API calls SHALL stay same-origin and carry the Clerk session cookie, with no auth header added by the app.

#### Scenario: API call credentials
- **WHEN** the signed-in page posts to `/api/chat`
- **THEN** the request carries the Clerk session cookie and no `Authorization` header

#### Scenario: Session expired mid-conversation
- **WHEN** an API call returns 401
- **THEN** the sign-in page is shown, and after signing in the user returns to the conversation

### Requirement: Connect card
When the assistant requests an issue-tracker connection, the conversation SHALL show a card naming the issue tracker with Connect and Not now actions. Connect SHALL start the popup login. On success the card SHALL show "Connected as <name> (<role>)" and continue the conversation. Not now SHALL decline. A failed or cancelled login SHALL leave the card pending so the user can try again.

#### Scenario: Connect from the card
- **WHEN** the user clicks Connect and completes the login
- **THEN** the card shows the connected persona and role, and the assistant continues the original request

#### Scenario: Not now
- **WHEN** the user clicks Not now
- **THEN** the card shows that the connection was declined, and the assistant answers without the issue tracker

#### Scenario: Login cancelled
- **WHEN** the user closes the popup or denies consent
- **THEN** the card stays pending with Connect available again

#### Scenario: Reopened conversation
- **WHEN** a saved conversation with an answered connect card is reopened
- **THEN** the card shows its final state and offers no actions

#### Scenario: Continuing on a model without tools
- **WHEN** the user has answered the card and the chat continues on a model that can't use tools
- **THEN** the chat says to pick a model that supports tools and offers Continue, which resends the answered step on the selected model

### Requirement: Connections menu
The header SHALL have a Connections menu listing each MCP server and its status from the connection status endpoint. For a connected issue tracker it SHALL show the persona's name and role, with Switch user and Disconnect. For an unconnected one it SHALL offer Connect. Public servers SHALL be marked as needing no sign-in.

#### Scenario: Viewing the active persona
- **WHEN** a user connected as Alice opens the Connections menu
- **THEN** the issue tracker entry shows "Alice" and "admin"

#### Scenario: Disconnect
- **WHEN** the user clicks Disconnect
- **THEN** the issue tracker is shown as not connected, and the next chat request offers no issue-tracker tools

#### Scenario: Switch user
- **WHEN** the user clicks Switch user and signs in as Carol
- **THEN** the menu shows Carol with role `viewer`

#### Scenario: Development mode
- **WHEN** the app runs locally with dev tokens
- **THEN** the menu shows the configured persona and role, without Connect, Switch user or Disconnect

### Requirement: Connection state shared across tabs
A connection change made in one tab (connect, switch user or disconnect) SHALL update the Connections menu and any pending connect card in every open tab of the app, without reloading.

#### Scenario: Two tabs open
- **WHEN** the user connects the tracker from the Connections menu in one tab while a connect card is pending in another
- **THEN** the other tab's menu shows the connection, and its pending card completes and continues its conversation

### Requirement: Response progress indicator
While a reply is in flight and the latest assistant output shows no part that is still streaming, the conversation SHALL show a progress row below the last message. It SHALL read "Thinking…" before the reply's first part, "Running <tool>…" while a tool call waits for its output, and "Working…" otherwise. The row SHALL disappear once a reasoning or text part streams, or the reply ends.

#### Scenario: Before the first part
- **WHEN** the user sends a message and no part of the reply has arrived
- **THEN** a "Thinking…" row shows below the user's message

#### Scenario: First text arrives
- **WHEN** the first text of the reply streams in
- **THEN** the progress row is removed and the text shows in its place

#### Scenario: Tool running
- **WHEN** the model has called `cf-docs_search_docs` and its output hasn't arrived
- **THEN** the row reads "Running cf-docs_search_docs…"

#### Scenario: Between agent steps
- **WHEN** a tool's output has arrived and the next step hasn't produced a part yet
- **THEN** the row reads "Working…"

#### Scenario: Waiting for the user
- **WHEN** the reply has paused for a confirmation or connect card
- **THEN** no progress row is shown

### Requirement: Progress announced to assistive technology
The progress row SHALL be in a polite live region, so screen readers announce that a reply is in progress, and SHALL respect the user's reduced-motion setting.

#### Scenario: Screen reader user sends a message
- **WHEN** a screen reader user sends a message
- **THEN** the screen reader announces that the assistant is thinking

#### Scenario: Reduced motion
- **WHEN** the user's system asks for reduced motion
- **THEN** the progress row shows without its shimmer animation

### Requirement: Reasoning without visible text
A reasoning part whose text is empty SHALL render as a single non-expandable line, reading "Thinking" while it streams and "Thought" (with its duration when known) after. It MUST NOT render an empty collapsible panel.

#### Scenario: Provider omits thinking text
- **WHEN** a reasoning part finishes with empty text
- **THEN** a "Thought for Ns" line shows and there is nothing to expand

#### Scenario: Summarized thinking
- **WHEN** a reasoning part has text
- **THEN** it renders as the existing collapsible trace
