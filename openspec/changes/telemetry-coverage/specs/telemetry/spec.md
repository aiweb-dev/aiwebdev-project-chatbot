# Spec Delta

## MODIFIED Requirements

### Requirement: Flush after stream end
Pending exports SHALL be flushed after the response stream finishes, not when the response object is created, so spans carry full token usage. The flush SHALL also cover model calls that run after the answer but before the message finishes, such as the follow-up suggestion call. The flush SHALL run in the background via `waitUntil`, and flush errors SHALL be ignored.

#### Scenario: Token counts present
- **WHEN** a streamed reply finishes
- **THEN** the exported generation has non-zero output token usage

#### Scenario: Follow-up call exported
- **WHEN** a reply finishes and the follow-up suggestion call completes
- **THEN** Langfuse receives the follow-up call's generation, with its token usage, even though it ended after the answer's stream

### Requirement: Function naming per model
Each trace SHALL be named by the selected model's telemetry ID: `openai-chat` for `openai/gpt-6-luna` and `ollama-chat` for `ollama/gemma4:12b`.

#### Scenario: OpenAI trace name
- **WHEN** a request uses `openai/gpt-6-luna`
- **THEN** the trace's function ID is `openai-chat`

## ADDED Requirements

### Requirement: Session and user attributes
Every span SHALL carry `langfuse.session.id` set to the chat ID when one was accepted, and `langfuse.user.id` set to the authenticated user. Missing values SHALL leave the attribute off.

#### Scenario: Request without a chat ID
- **WHEN** a signed-in request arrives without a chat ID (for example, an eval)
- **THEN** spans carry `langfuse.user.id` and have no `langfuse.session.id`

#### Scenario: Conversation grouping
- **WHEN** several messages are sent in one chat
- **THEN** their traces share the same `langfuse.session.id`

### Requirement: Post-answer calls share the turn's context
Model calls made for a chat turn after its answer, such as the follow-up suggestion call, SHALL carry the same session, user, model, effort and prompt-version attributes and the same function ID as the turn's answer.

#### Scenario: Follow-up call grouped with its message
- **WHEN** a reply in a chat finishes and the follow-up suggestion call runs
- **THEN** that call's spans carry the chat's `langfuse.session.id`, the user's `langfuse.user.id` and the turn's model and effort

#### Scenario: Langfuse cost matches message usage
- **WHEN** a message's usage metadata counts the answer and the follow-up call
- **THEN** Langfuse holds a generation for each of those calls, attributed to the same session and user

### Requirement: Bug-report draft traced
The bug-report workflow's draft call SHALL be traced to Langfuse like a chat call. It SHALL carry the starter's user id and, when the run came from a saved chat, that chat's ID as session. Its spans SHALL be exported before the draft step completes. A telemetry failure MUST NOT fail or retry the step.

#### Scenario: Draft appears under the chat
- **WHEN** a user in a saved chat starts a bug report and the draft step completes
- **THEN** Langfuse holds the draft generation with that chat's `langfuse.session.id` and the user's `langfuse.user.id`

#### Scenario: Langfuse unreachable
- **WHEN** the Langfuse export fails during the draft step
- **THEN** the draft step still completes with its draft

## REMOVED Requirements

### Requirement: Sessions and users
**Reason**: Its "Anonymous local request" scenario describes requests without a Cloudflare Access JWT; every route now requires Clerk sign-in, so there are no anonymous requests.
**Migration**: Replaced by "Session and user attributes", which keeps the same attributes and the conversation-grouping scenario, and covers signed-in requests without a chat ID.
