# model-providers Specification

## Purpose

Defines where a signed-in user's models come from and how the chatbot reaches them: the user's own Cloudflare AI Gateway (credentials and preferences kept in Clerk by the course website), and Ollama models discovered at the user's Ollama host.

## Requirements

### Requirement: Gateway credentials from the user's Clerk account
The backend SHALL read the signed-in user's AI Gateway connection (account id, gateway id, token) from their Clerk private metadata and their preferences (default model, Ollama host and model) from their public metadata, in the format the course website stores. The chatbot MUST NOT write either.

#### Scenario: Connected user
- **WHEN** a signed-in user whose Clerk account holds a verified gateway connection sends a chat request
- **THEN** the hosted model call is sent through that user's gateway with that user's token

#### Scenario: Settings changed on the website
- **WHEN** a user replaces their gateway token on the course website
- **THEN** the chatbot uses the new token within 60 seconds, without the user signing in again

### Requirement: Development fallback for the gateway connection
When `ENVIRONMENT` is `development` and the user's Clerk account holds no gateway connection, the backend SHALL use the gateway in `AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_ID` (default `default`) and `AI_GATEWAY_TOKEN`, and `AI_MODEL` as the saved model when the user has none. Values that fail the same validation as the website's MUST count as not set. Metadata that exists SHALL always win, and the fallback MUST NOT apply in any other environment.

#### Scenario: Learner with their own Clerk app
- **WHEN** a signed-in learner whose Clerk account has no AI metadata runs `pnpm dev` with a gateway in `.dev.vars`
- **THEN** their chats and `/api/models` use that gateway

#### Scenario: Deployed
- **WHEN** the same variables are present but `ENVIRONMENT` is not `development`
- **THEN** they are ignored and a user without metadata sees the setup message

### Requirement: Gateway token stays on the server
The user's gateway token MUST NOT appear in any response, stream part, saved message, workflow parameter, log line or trace attribute.

#### Scenario: Inspecting responses
- **WHEN** a connected user loads `/api/models`, sends a chat message and opens a saved chat
- **THEN** no response body or stream contains the gateway token or any part of it

### Requirement: No provider keys held by the app
Hosted model calls SHALL authenticate only with the user's gateway token. The gateway SHALL supply the vendor credential from the user's stored keys or Unified Billing. The app MUST hold no vendor API keys.

#### Scenario: Anthropic model with a stored key
- **WHEN** a user whose gateway stores an Anthropic key picks an `anthropic/…` model
- **THEN** the call succeeds and no Anthropic key is sent by the app

### Requirement: Model ids follow the gateway naming
Model ids SHALL be the gateway's model strings: `{provider}/{model}` (for example `openai/gpt-6-luna`), `@cf/…` for Workers AI, and `ollama/{name}` for models on the user's Ollama host.

#### Scenario: Workers AI id
- **WHEN** a request names `@cf/google/gemma-4-26b-a4b-it`
- **THEN** the call goes to Workers AI through the user's gateway

#### Scenario: Ollama id
- **WHEN** a request names `ollama/gemma4:12b`
- **THEN** the call goes to the user's Ollama host for model `gemma4:12b`, not through the gateway

### Requirement: Vendor-native calls for known providers
For providers in the model catalog with a native integration (at least OpenAI, Anthropic and Workers AI), calls SHALL use the provider's own API through the gateway's provider endpoint, so provider-specific options such as reasoning effort and thinking budgets apply. Other `{provider}/{model}` ids SHALL use the gateway's provider-neutral route.

#### Scenario: Anthropic thinking
- **WHEN** a request uses an `anthropic/…` model with effort `high`
- **THEN** the call reaches Anthropic's native API through the gateway with extended thinking enabled

#### Scenario: Provider without a native integration
- **WHEN** the user's saved default model is `mistral/mistral-large`
- **THEN** the call is sent through the gateway's provider-neutral route and still answers

### Requirement: Model catalog
The backend SHALL keep a catalog of hosted models it knows. Each entry SHALL state its display name, provider, whether it supports tools, the reasoning-effort levels it offers and its default level, and MAY state a price. The catalog SHALL include `openai/gpt-6-luna` and `@cf/google/gemma-4-26b-a4b-it`. Adding a hosted model SHALL require only a new catalog entry.

#### Scenario: Catalog entry without a price
- **WHEN** a catalog model has no price
- **THEN** it is still offered and its cost is reported as unknown

### Requirement: The user's saved model is always offered
When the user's saved default model is not in the catalog, it SHALL still be offered, with tools enabled, no effort control and an unknown price.

#### Scenario: Uncatalogued saved model
- **WHEN** a user's saved default model is `groq/llama-4-scout`
- **THEN** `/api/models` lists it, and requests may use it

### Requirement: Default model
When a request names no model, the backend SHALL use the user's saved default model: `ollama/{ollamaModel}` when their active backend is Ollama and that model is available, otherwise their saved gateway model, otherwise `@cf/google/gemma-4-26b-a4b-it`. The bug-report workflow has no default of its own.

#### Scenario: New gateway, nothing saved
- **WHEN** a user with a gateway connection and no saved model sends a message without `model`
- **THEN** the reply comes from `@cf/google/gemma-4-26b-a4b-it` through their gateway

#### Scenario: Ollama is the active backend
- **WHEN** a user's active backend is Ollama with model `qwen3:8b`, and their Ollama host lists it
- **THEN** a request without `model` uses `ollama/qwen3:8b`

### Requirement: Reasoning effort levels
Requests MAY carry an `effort` of `off`, `low`, `medium` or `high`. Each model SHALL translate the level into its provider's own setting. A model SHALL offer only the levels its provider supports, and an omitted effort SHALL mean the model's default level.

#### Scenario: OpenAI reasoning model
- **WHEN** a request uses `openai/gpt-6-luna` with effort `low`
- **THEN** the model is called with low reasoning effort

#### Scenario: Effort omitted
- **WHEN** a request uses a model with effort levels and sends no `effort`
- **THEN** the model's default level applies

#### Scenario: Model without effort control
- **WHEN** a model offers no effort levels
- **THEN** it is called with no reasoning settings

### Requirement: Ollama host
The Ollama host SHALL be the user's saved Ollama host. In local development only, when the user has none, the backend SHALL fall back to `OLLAMA_BASE_URL` (default `http://localhost:11434`). The backend SHALL send no credentials to the Ollama host.

#### Scenario: Deployed user with a tunnel host
- **WHEN** a deployed user's saved Ollama host is a public tunnel URL that reaches their Ollama
- **THEN** their Ollama models are listed and usable from the deployed chatbot

#### Scenario: Deployed user with a localhost host
- **WHEN** a deployed user's saved Ollama host is `http://localhost:11434`
- **THEN** no Ollama models are listed, and the rest of the model list still loads

### Requirement: Ollama model discovery
The backend SHALL list the models installed on the user's Ollama host and, for each, read its parameter size, quantization, and whether it supports tools and thinking. These SHALL set the model's tool support and effort levels. Because the Ollama provider only switches thinking on or off, a model that supports thinking SHALL offer the `off` and `high` levels, however many named levels it reports.

#### Scenario: Model without tool support
- **WHEN** an installed Ollama model doesn't report tool support
- **THEN** it is listed with tools off, and chat requests using it offer no tools

#### Scenario: Model that supports thinking
- **WHEN** an installed model supports thinking, with or without named levels
- **THEN** it offers only the `off` and `high` effort levels, where `high` turns thinking on

### Requirement: Ollama discovery does not block the chat
Discovery SHALL time out after 3 seconds, its results SHALL be cached per host for at most 60 seconds, and an unreachable host SHALL yield no Ollama models rather than an error.

#### Scenario: Ollama stopped
- **WHEN** the user's Ollama host doesn't answer
- **THEN** `/api/models` returns the gateway models within about 3 seconds and no Ollama models

### Requirement: Model list endpoint
`GET /api/models` SHALL return the signed-in user's available models, each with id, display name, provider, source (`gateway` or `ollama`), tool support, effort levels, default level, and details when known (Ollama size and quantization). It SHALL also return the default model id and whether a gateway is connected.

#### Scenario: Connected user with Ollama
- **WHEN** a user with a gateway connection and a reachable Ollama host requests `/api/models`
- **THEN** the list contains the catalog models, their saved model if uncatalogued, and their installed Ollama models

#### Scenario: Nothing configured
- **WHEN** a signed-in user with no gateway connection and no reachable Ollama requests `/api/models`
- **THEN** the list is empty, `gatewayConnected` is false, and the response carries the course website's AI settings URL

### Requirement: Gateway models need a connection
Gateway-routed models SHALL be offered only to users with a gateway connection.

#### Scenario: Ollama-only user
- **WHEN** a user without a gateway connection but with a reachable Ollama host requests `/api/models`
- **THEN** only their Ollama models are listed

### Requirement: Gateway failures are explained
When the user's gateway rejects the token or can't be found, the chat SHALL end with an error telling the user to reconnect their gateway in the course website's AI settings. Other provider errors SHALL be relayed with their provider's message.

#### Scenario: Revoked token
- **WHEN** a user's stored gateway token has been revoked and they send a message
- **THEN** the chat shows an error that names the AI settings page and no answer is produced
