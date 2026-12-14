# Proposal

## Why

The chatbot runs every hosted model on one operator-owned OpenAI key, offers a hard-coded two-model list, and can't change how hard a model reasons. Course learners already connect their own Cloudflare AI Gateway on the ai-web.dev website (stored in Clerk), so the chatbot can serve the same learners on their own gateway: they get their own logs, rate limits and spend limits, and the app holds no provider keys. Sharing the website's Clerk login is also the first step toward one account across the course website and its projects.

## What Changes

- **In-app Clerk sign-in, shared with the website.**
  - The chatbot signs users in with Clerk, using the same Clerk instances as the website: the development instance locally, the production instance when deployed.
  - On `*.ai-web.dev`, a website session carries over to the chatbot. The chatbot also has its own sign-in page.
  - **BREAKING:** Cloudflare Access is removed, along with `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and the Access JWT code.
- **No sign-in, no models.**
  - Every `/api/*` route except the OAuth client metadata requires a Clerk session or a Clerk API key.
  - **BREAKING:** the anonymous `local` owner goes away. Local development needs a signed-in dev-instance user.
- **Each user's own AI Gateway.**
  - Hosted model calls use the gateway saved in the user's Clerk `privateMetadata.aiGateway`. The website writes and verifies it; the chatbot only reads it.
  - **BREAKING:** `OPENAI_API_KEY`, `AI_GATEWAY_TOKEN`, `AI_GATEWAY_ACCOUNT_ID` and `AI_GATEWAY_NAME` are removed.
- **Models named like the website names them.**
  - Model ids use the website's strings: `openai/…`, `anthropic/…`, `@cf/…`, and `ollama/<name>` for local models.
  - Known vendors are called through their vendor-native gateway endpoints, so native options such as reasoning and thinking budgets keep working.
  - The default is the user's saved model, falling back to `@cf/google/gemma-4-26b-a4b-it`.
  - **BREAKING:** the model id `gpt-6-luna` becomes `openai/gpt-6-luna`, and `gemma4:12b` becomes `ollama/gemma4:12b`.
- **Model list from the backend.** A new `GET /api/models` returns the models this user can pick. It covers the curated gateway models and the Ollama models found at the user's Ollama host. The frontend's hard-coded list goes away.
- **Reasoning effort.**
  - Requests accept an `effort` level, and each model maps it to its own provider options.
  - The prompt input gets an effort selector next to the model selector, offering only the levels the chosen model supports.
  - The effort choice is not saved.
- **Deeper Ollama integration.**
  - Ollama models are discovered from the user's Ollama host, with their size, quantization and capabilities.
  - Tool support and effort levels come from Ollama itself rather than being hard-coded.
  - New docs explain how to expose Ollama through a Cloudflare Tunnel so the deployed chatbot can reach it.
- **Workflow uses the chosen model.** The bug-report draft step runs on the model and effort the user chose, through the starter's own gateway.
- **BREAKING: per-conversation token cap removed.** `CHAT_TOKEN_CAP` and the stored token total are dropped. Spend control moves to each user's gateway spend limits.
- **BREAKING: owners are Clerk user ids.** Conversations, issue-tracker tokens and bug reports stored under Access-era owners are discarded.
- **Evals authenticate.** Evals and CI call the API with a Clerk API key belonging to a dedicated CI user, whose metadata holds a gateway.

## Capabilities

### New Capabilities
- `model-providers`: the user's model sources and how the chatbot reaches them:
  - reading AI Gateway credentials and preferences from Clerk;
  - the model catalog, and transport by model-id prefix;
  - reasoning-effort mapping;
  - Ollama discovery;
  - `GET /api/models`.

### Modified Capabilities
- `auth`: replaced. In-app Clerk sessions and API keys instead of Cloudflare Access, a sign-in page, sessions shared with the website, and protected API routes.
- `chat-api`: the model selection default, the registry, rejecting unknown models, AI Gateway routing (now the user's gateway), and a new `effort` parameter.
- `chat-ui`: the model picker reads `GET /api/models`, the effort selector is added, and the "no in-app authentication" rule is replaced by sign-in.
- `chat-persistence`: owners are Clerk users; the local anonymous owner is removed.
- `usage-and-cost`: the per-conversation token cap is removed.
- `bug-report-workflow`: the draft uses the chosen model on the starter's gateway; approval is starter-only in every environment.
- `telemetry`: the user id comes from Clerk, and trace names come from the model's provider.
- `guardrails`: the `simple` tier's moderation call goes through the user's gateway.
- `deployment`: Clerk configuration and secrets replace Access and provider keys, the client metadata route is public without an Access bypass, and the Ollama-over-Tunnel docs are added.
- `evals`: the eval provider authenticates with a Clerk API key.

## Impact

- **Backend:**
  - `providers.ts` (registry and transport);
  - `routes/chat.ts`, `routes/chats.ts`, `routes/workflows.ts`, `routes/oauth.ts`;
  - `auth/` (Access code replaced by Clerk);
  - new `routes/models.ts`;
  - `usage.ts` (token cap removed);
  - `guardrails/` (moderation transport);
  - `workflows/bug-report.ts` (draft model and credentials);
  - `chats/store.ts`, `telemetry.ts`, `types.ts`;
  - a D1 migration that drops `token_total` and clears Access-era rows.
- **Frontend:** `ClerkProvider` and a sign-in route; `c.$chatId.tsx` gets the picker from `/api/models`, the effort selector and the transport body; the header gets a user button.
- **Dependencies:**
  - Added: `@clerk/react` (frontend); `@clerk/backend`, `@ai-sdk/anthropic` and `@ai-sdk/openai-compatible` (backend).
  - `agents` (for Cloudflare's `createAI`) is added only if the design's spike shows it works with the website's Run-only token.
  - `ollama-ai-provider-v2` stays.
- **Configuration:**
  - Added: `CLERK_SECRET_KEY` (secret), `VITE_CLERK_PUBLISHABLE_KEY` (frontend build), `CLERK_PUBLISHABLE_KEY` and `AI_SETTINGS_URL` (backend vars).
  - Removed: `OPENAI_API_KEY`, `AI_GATEWAY_*`, `ACCESS_*`, `CHAT_TOKEN_CAP`.
  - The CI secret `AI_GATEWAY_TOKEN` is replaced by `CLERK_EVAL_API_KEY`.
- **Ops:** delete the Cloudflare Access application once the switch is live. Add the chatbot's origins to the Clerk instances' allowed origins and redirect URLs if needed.
- **Course website:** no code change. Its `ai-key-storage` spec becomes the source of truth for the metadata the chatbot reads.
- **Out of scope:**
  - Writing gateway or Ollama settings from the chatbot (the website owns them).
  - Ollama called from the browser.
  - Listing a gateway's stored keys or aliases (that needs a broader token).
  - Persisting the model or effort per chat.
