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
Pending exports SHALL be flushed after the response stream finishes, not when the response object is created, so spans carry full token usage. The flush SHALL run in the background via `waitUntil`, and flush errors SHALL be ignored.

#### Scenario: Token counts present
- **WHEN** a streamed reply finishes
- **THEN** the exported generation has non-zero output token usage

### Requirement: Sessions and users
Every span SHALL carry `langfuse.session.id` set to the chat ID when one was accepted, and `langfuse.user.id` set to the authenticated user's Clerk user id. Missing values SHALL leave the attribute off.

#### Scenario: Anonymous local request
- **WHEN** a request arrives with no Clerk session or API key, locally or deployed
- **THEN** it is refused with 401 before any model call, so no span is exported for it

#### Scenario: API key request
- **WHEN** the eval provider sends a request with the CI user's API key
- **THEN** its spans carry the CI user's Clerk user id as `langfuse.user.id`

#### Scenario: Conversation grouping
- **WHEN** several messages are sent in one chat
- **THEN** their traces share the same `langfuse.session.id`

### Requirement: Function naming per model
Each trace SHALL be named by the selected model's provider: `openai-chat`, `anthropic-chat`, `workers-ai-chat` and `ollama-chat` for those providers, and `gateway-chat` for any other gateway model. The trace SHALL also record the model id and the effort level used.

#### Scenario: OpenAI trace name
- **WHEN** a request uses `openai/gpt-6-luna` with effort `low`
- **THEN** the trace's function ID is `openai-chat` and it records the model id and effort `low`

#### Scenario: Uncatalogued gateway model
- **WHEN** a request uses `groq/llama-4-scout`
- **THEN** the trace's function ID is `gateway-chat`
