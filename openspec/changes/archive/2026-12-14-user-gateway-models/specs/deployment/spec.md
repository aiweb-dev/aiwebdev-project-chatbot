# Spec Delta

## ADDED Requirements

### Requirement: Ollama over a Cloudflare Tunnel guide
The repository SHALL include a guide for making a learner's local Ollama reachable from the deployed chatbot through a Cloudflare Tunnel, and for saving the tunnel URL as their Ollama host in the course website's AI settings. It SHALL state that the tunnel exposes Ollama publicly without authentication, and how to stop it.

#### Scenario: Following the guide
- **WHEN** a learner with Ollama running follows the guide and saves the tunnel URL in the website's AI settings
- **THEN** their installed models appear in the deployed chatbot's model picker and answer messages

#### Scenario: Stopping the tunnel
- **WHEN** the learner stops the tunnel as the guide describes
- **THEN** their Ollama models disappear from the deployed chatbot's picker and nothing else breaks

### Requirement: Clerk configuration per environment
Local development SHALL use the course website's Clerk development instance and production SHALL use its production instance. The publishable key SHALL be available to the frontend build and the backend, and the secret key SHALL exist only on the backend.

#### Scenario: Local sign-in
- **WHEN** a developer fills in the development instance's keys and runs `pnpm dev`
- **THEN** they can sign in on `localhost:5173` with a user of the development instance

#### Scenario: Secret key stays out of the bundle
- **WHEN** the frontend is built
- **THEN** the built assets contain the publishable key and not the secret key

## MODIFIED Requirements

### Requirement: Manual deploy
Deployment SHALL be `pnpm run deploy` from a developer machine, which builds and then runs `wrangler deploy`. Production secrets (`CLERK_SECRET_KEY`, `TOKEN_ENCRYPTION_KEY`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `E2B_API_KEY`) SHALL be Worker secrets and MUST NOT be committed. The Worker MUST NOT need any model provider key or AI Gateway token.

#### Scenario: Deploy command
- **WHEN** a developer runs `pnpm run deploy` at the root
- **THEN** the frontend and backend are built and the Worker is deployed

#### Scenario: No provider secrets
- **WHEN** the deployed Worker's secrets are listed
- **THEN** there is no `OPENAI_API_KEY` or `AI_GATEWAY_TOKEN`

### Requirement: Production configuration
Production vars SHALL set `MCP_IMPL` to `raw`, `GUARDRAIL_TIER` to `simple`, `SANDBOX_PROVIDER` to `e2b`, the Clerk publishable key of the production instance, and the course website's AI settings URL. The Worker SHALL have a Workers AI binding and observability logs enabled. Ollama is reached only at each user's own saved Ollama host.

#### Scenario: Ollama unavailable at the edge
- **WHEN** the app runs in production
- **THEN** guardrails do not use the `local` tier, and Ollama models are offered only to users whose saved Ollama host is reachable from the Worker

### Requirement: Client metadata is publicly reachable
The deployed Worker SHALL serve its OAuth Client ID Metadata Document at a fixed path without requiring sign-in, while every other API and OAuth path requires sign-in.

#### Scenario: Issue tracker fetches the metadata
- **WHEN** the issue-tracker server fetches the chatbot's client metadata URL without credentials
- **THEN** it receives the JSON document, not a sign-in page or a 401

#### Scenario: Other paths stay protected
- **WHEN** an unauthenticated request asks for `/api/chat`
- **THEN** the response is 401
