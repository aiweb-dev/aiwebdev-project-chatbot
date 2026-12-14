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
The conversation SHALL offer a scroll-to-bottom button and, once there is at least one message, a download button for the conversation. The submit button SHALL reflect the streaming status.

#### Scenario: Download available
- **WHEN** the conversation has messages
- **THEN** a download button is shown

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
