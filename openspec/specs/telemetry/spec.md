# telemetry Specification

## Purpose

Traces every model call to Langfuse over OpenTelemetry, with model, token usage, prompts, completions and tool calls, grouped by chat session and user, in a way that works inside Cloudflare Workers.

## Requirements

### Requirement: Langfuse OTLP export
The backend SHALL export AI SDK `gen_ai.*` spans to `<LANGFUSE_BASE_URL>/api/public/otel/v1/traces` (default base `https://us.cloud.langfuse.com`) using `fetch`, Basic auth built from `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`, and the header `x-langfuse-ingestion-version: 4`.

#### Scenario: Trace for a chat turn
- **WHEN** a chat request completes
- **THEN** Langfuse receives a trace with the model name, input and output token counts, prompt and completion

### Requirement: Lazy idempotent initialization
Telemetry SHALL be initialized on the first `/api/*` request, because Worker bindings are not available at module scope. Later calls SHALL be no-ops. Spans SHALL carry the resource attribute `service.name: chatbot`.

#### Scenario: Repeated requests
- **WHEN** several requests hit the same isolate
- **THEN** only one tracer provider is created

### Requirement: Immediate span export
Each span SHALL be exported as soon as it ends, with no batching timers, because Worker isolates are short-lived.

#### Scenario: Span ends
- **WHEN** a model-call span ends
- **THEN** its export request starts without waiting for a batch

### Requirement: Flush after stream end
Pending exports SHALL be flushed after the response stream finishes, not when the response object is created, so spans carry full token usage. The flush SHALL also cover model calls that run after the answer but before the message finishes, such as the follow-up suggestion call. The flush SHALL run in the background via `waitUntil`, and flush errors SHALL be ignored.

#### Scenario: Token counts present
- **WHEN** a streamed reply finishes
- **THEN** the exported generation has non-zero output token usage

#### Scenario: Follow-up call exported
- **WHEN** a reply finishes and the follow-up suggestion call completes
- **THEN** Langfuse receives the follow-up call's generation, with its token usage, even though it ended after the answer's stream

### Requirement: Session and user attributes
Every span SHALL carry `langfuse.session.id` set to the chat ID when one was accepted, and `langfuse.user.id` set to the authenticated user's Clerk user id. Missing values SHALL leave the attribute off.

#### Scenario: Request without a chat ID
- **WHEN** a signed-in request arrives without a chat ID (for example, an eval)
- **THEN** spans carry `langfuse.user.id` and have no `langfuse.session.id`

#### Scenario: Anonymous request
- **WHEN** a request arrives with no Clerk session or API key, locally or deployed
- **THEN** it is refused with 401 before any model call, so no span is exported for it

#### Scenario: API key request
- **WHEN** the eval provider sends a request with the CI user's API key
- **THEN** its spans carry the CI user's Clerk user id as `langfuse.user.id`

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

### Requirement: Function naming per model
Each trace SHALL be named by the selected model's provider: `openai-chat`, `anthropic-chat`, `workers-ai-chat` and `ollama-chat` for those providers, and `gateway-chat` for any other gateway model. The trace SHALL also record the model id and the effort level used.

#### Scenario: OpenAI trace name
- **WHEN** a request uses `openai/gpt-6-luna` with effort `low`
- **THEN** the trace's function ID is `openai-chat` and it records the model id and effort `low`

#### Scenario: Uncatalogued gateway model
- **WHEN** a request uses `groq/llama-4-scout`
- **THEN** the trace's function ID is `gateway-chat`
