# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: No in-app authentication
**Reason**: Sign-in moves into the app with Clerk, shared with the course website.
**Migration**: See "Signed-in chat" in this spec and "In-app Clerk sign-in" in `auth`.
