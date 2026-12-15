# deployment Specification

## Purpose

How the monorepo is developed locally, built, and shipped to production as a single Cloudflare Worker serving both the SPA and the API.

## Requirements

### Requirement: Monorepo layout
The repository SHALL be a pnpm workspace with three packages: `frontend` (React + Vite SPA), `backend` (Hono on Cloudflare Workers) and `evals` (eval tooling, kept out of the Worker bundle). Local development SHALL use Node 22.

#### Scenario: Eval dependencies isolated
- **WHEN** the Worker is built
- **THEN** eval dependencies such as promptfoo and braintrust are not in its bundle

### Requirement: Local development
`pnpm dev` at the root SHALL run the backend (`wrangler dev`, port 8788) and the frontend (Vite, port 5173) together, with Vite proxying `/api` to `localhost:8788`. Port 8787 is left free for the course's issue-tracker MCP server. Local secrets SHALL live in `packages/backend/.dev.vars`, which MUST be gitignored, and the repo SHALL ship `packages/backend/.dev.vars.example` listing every variable with placeholder values.

#### Scenario: Dev chat request
- **WHEN** the frontend on `localhost:5173` posts to `/api/chat`
- **THEN** Vite forwards it to the backend on port 8788

#### Scenario: Running beside the issue tracker
- **WHEN** the issue-tracker server runs on port 8787 and the chatbot runs `pnpm dev`
- **THEN** both start without a port conflict

#### Scenario: First-time setup
- **WHEN** a learner copies `.dev.vars.example` to `.dev.vars` and fills in their keys
- **THEN** the backend starts with every variable it reads defined

### Requirement: Build order
`pnpm build` SHALL build the frontend first and then the backend, because the backend bundles `frontend/dist` as static assets.

#### Scenario: Clean build
- **WHEN** `pnpm build` runs in a fresh checkout
- **THEN** `frontend/dist` exists before the backend dry-run bundle is produced

### Requirement: Single Worker topology
Production SHALL be one Worker named `chatbot` that serves the Vite build as Workers Static Assets, runs the Hono app only for `/api/*`, and falls back to `index.html` for other unmatched paths so client-side routes work.

#### Scenario: Deep link
- **WHEN** a browser requests a non-API path that is not a static file
- **THEN** the SPA's `index.html` is served

#### Scenario: API path
- **WHEN** a request targets `/api/chat`
- **THEN** the Worker code handles it before static assets

### Requirement: Production hostname
The Worker SHALL be served at `https://chatbot.course-projects.ai-web.dev` through a Workers Custom Domain, which creates its DNS record and certificate on deploy.

#### Scenario: Deploy creates the domain
- **WHEN** `wrangler deploy` runs with the custom domain route
- **THEN** the hostname resolves to the Worker over HTTPS

### Requirement: Manual deploy
Deployment SHALL be `pnpm run deploy` from a developer machine, which builds and then runs `wrangler deploy`. Production secrets (`CLERK_SECRET_KEY`, `TOKEN_ENCRYPTION_KEY`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `E2B_API_KEY`) SHALL be Worker secrets and MUST NOT be committed. The Worker MUST NOT need any model provider key or AI Gateway token.

#### Scenario: Deploy command
- **WHEN** a developer runs `pnpm run deploy` at the root
- **THEN** the frontend and backend are built and the Worker is deployed

#### Scenario: No provider secrets
- **WHEN** the deployed Worker's secrets are listed
- **THEN** there is no `OPENAI_API_KEY` or `AI_GATEWAY_TOKEN`

### Requirement: Production configuration
Production vars SHALL set `MCP_IMPL` to `raw`, `GUARDRAIL_TIER` to `simple`, `SANDBOX_PROVIDER` to `e2b`, the Clerk publishable key of the production instance, and the course website's AI settings URL. The Worker SHALL have a Workers AI binding and observability logs enabled, with invocation logs disabled because each request writes its own record (see `request-logging`). Ollama is reached only at each user's own saved Ollama host.

#### Scenario: Ollama unavailable at the edge
- **WHEN** the app runs in production
- **THEN** guardrails do not use the `local` tier, and Ollama models are offered only to users whose saved Ollama host is reachable from the Worker

#### Scenario: One log entry per request
- **WHEN** the deployed Worker handles an `/api` request
- **THEN** Workers Logs holds that request's record and no separate invocation log entry for it

### Requirement: Workflow and database bindings
The Worker SHALL bind the bug-report Workflow and a D1 database in local development and in production, and its D1 schema SHALL be applied with a documented command.

#### Scenario: Fresh deploy
- **WHEN** the Worker is deployed with the documented setup steps
- **THEN** the workflow can be started and conversations are stored

### Requirement: Client metadata is publicly reachable
The deployed Worker SHALL serve its OAuth Client ID Metadata Document at a fixed path without requiring sign-in, while every other API and OAuth path requires sign-in.

#### Scenario: Issue tracker fetches the metadata
- **WHEN** the issue-tracker server fetches the chatbot's client metadata URL without credentials
- **THEN** it receives the JSON document, not a sign-in page or a 401

#### Scenario: Other paths stay protected
- **WHEN** an unauthenticated request asks for `/api/chat`
- **THEN** the response is 401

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
