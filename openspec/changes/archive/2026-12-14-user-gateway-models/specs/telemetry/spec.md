# Spec Delta

## MODIFIED Requirements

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
