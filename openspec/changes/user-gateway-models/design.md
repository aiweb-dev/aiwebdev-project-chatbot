# Design

## Context

See proposal.md for the motivation and the specs in this change for the required behavior. Facts that shape the approach:

- **Current code.** `providers.ts` holds a static registry. `gatewayOpenAIConfig()` builds an OpenAI client pointed at one operator-owned gateway, using `OPENAI_API_KEY` and `AI_GATEWAY_TOKEN`. The frontend keeps its own copy of the model list and shows Ollama only when `import.meta.env.DEV` is set. Identity comes from the Cloudflare Access JWT (`auth/access.ts`), with `local` as the owner in development.
- **The website's contract.** The website (`website/openspec/specs/ai-key-storage`) stores data in Clerk.
  - `privateMetadata.aiGateway = { accountId, gatewayId, token, verified_at }`.
  - `publicMetadata` holds `aiProvider` (`gateway` | `ollama` | null), `aiModel`, `ollamaHost` and `ollamaModel`.
  - Its token is checked against the gateway's `/compat` endpoint with `cf-aig-authorization` only. The settings page asks for the AI Gateway Run permission.
- **The website's Ollama calls happen in the browser** (`bridge.ts`). The chatbot's agent loop (tools, MCP, guardrails, workflow) runs in the Worker, so the Worker has to reach Ollama.
- **The AI Gateway has vendor-native endpoints** at `https://gateway.ai.cloudflare.com/v1/{account}/{gateway}/{provider}`. With a stored key (BYOK) or Unified Billing, only `cf-aig-authorization` is needed. On Anthropic's endpoint, a real `x-api-key` takes precedence over the stored key, so the client must not send one.
- **Clerk sessions are shared across subdomains** of a production instance's root domain, so `chatbot.course-projects.ai-web.dev` sees `ai-web.dev` sessions. `@clerk/backend`'s `authenticateRequest` accepts `acceptsToken: ["session_token", "api_key"]`.

## Goals / Non-Goals

**Goals:**
- One credential path. Every hosted call, including follow-ups, titles, moderation and the workflow draft, resolves the same user's gateway the same way.
- Model capabilities (tools, effort levels, price) live server-side in one place. The frontend only renders what `/api/models` returns.
- Ollama is discovered rather than declared, so the local-inference lesson can build on it.

**Non-Goals:**
- Sharing code with the website. The chatbot copies the small metadata type and validation instead of depending on the website's package.
- Caching gateway credentials across isolates, e.g. in KV or D1. They're read from Clerk each time.
- A protected Ollama tunnel. The chatbot sends no credentials to Ollama.

## Decisions

### D1. Identity: in-app Clerk, shared instances

- **Frontend:** `@clerk/react`.
  - `ClerkProvider` in `main.tsx`, with the publishable key from `VITE_CLERK_PUBLISHABLE_KEY`.
  - A `/sign-in` route rendering `<SignIn />`.
  - A root-layout gate that sends signed-out users to `/sign-in?redirect_url=<current>`.
  - `<UserButton />` in the header.
- **Backend:** Hono middleware on `/api/*` and `/oauth/*`.
  - `/oauth/client-metadata.json` is exempt.
  - The middleware calls `createClerkClient({ secretKey, publishableKey }).authenticateRequest(c.req.raw, { acceptsToken: ["session_token", "api_key"], authorizedParties: [APP_URL] })`.
  - It stores `{ userId }` on the context, or answers 401 `{ error: "auth_required" }`.
- **`authorizedParties` is required.** Sessions are shared across every `*.ai-web.dev` app, and this restricts session tokens to ones minted for the chatbot's origin.
- **The owner becomes the Clerk `userId`** everywhere `getOwner()` returns an email or `local` today: chats, OAuth tokens, bug reports and the Langfuse user.

*Alternative considered:* keep Access and look up the Clerk user by the Access email with a backend-only Clerk client. That's a smaller change, but it keeps two login systems, gives no shared session with the website, and needs a fake identity in local development. The user chose in-app Clerk to work toward one login across the course.

### D2. Credential resolution

`resolveAISettings(env, userId)` turns the user's Clerk data into this shape:

```ts
type AISettings = {
  gateway: { accountId; gatewayId; token } | null;
  provider: "gateway" | "ollama" | null;
  model: string | null;
  ollamaHost: string | null;
  ollamaModel: string | null;
};
```

- It calls `clerk.users.getUser(userId)` and validates both metadata objects with Zod. It copies the website's field rules (32-hex account id, gateway id pattern, token without whitespace); a malformed value counts as "not configured".
- **Per-isolate cache:** a `Map<userId, { settings, expires }>` with a **60-second** TTL. This limits Backend API calls, which are rate limited, to about one per user per minute per isolate. It also bounds how long a rotated token goes unnoticed, which is the 60-second scenario in the spec.
- **Development fallback:** `withDevFallback` fills a missing gateway and model from `.dev.vars` (`AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_ID`, `AI_GATEWAY_TOKEN`, `AI_MODEL`), only when `ENVIRONMENT=development`. A learner with their own Clerk app has no website-written metadata, so this is how their gateway reaches the chatbot. Metadata that exists wins, and nothing applies when deployed.
- **Failure handling:** a gateway auth failure (401/403 from the gateway) evicts the entry, so the next request re-reads Clerk.
- **Who calls it:** the chat route, `/api/models`, the guardrail middleware and the workflow's draft step. The workflow passes `owner` in its params and resolves credentials inside the step, so tokens never enter params or step outputs.

### D3. Transport: vendor-native gateway endpoints, built in-house

`gatewayModel(settings.gateway, modelId)` chooses the transport by id prefix:

| Prefix | Client | Gateway path |
|---|---|---|
| `openai/` | `@ai-sdk/openai`, `apiKey` placeholder, `Authorization` header removed | `/openai` |
| `anthropic/` | `@ai-sdk/anthropic`, `x-api-key` header removed | `/anthropic` |
| `@cf/` | OpenAI-compatible client | `/workers-ai/v1` |
| anything else | `@ai-sdk/openai-compatible`, model passed as typed (same as the website) | `/compat` |

- Every client sends `cf-aig-authorization: Bearer <token>`. Gateway models keep sending `cf-aig-cache-ttl`, and `usage.ts` keeps reading `cf-aig-cache-status`.
- **This is a generalization of today's `gatewayOpenAIConfig()`.** It only needs the gateway Run permission, which is exactly what the website verifies tokens against.

*Alternative considered:* Cloudflare's `createAI` from `agents/models/ai-sdk`. It wraps vendor model objects, removes vendor keys, and handles catalog ids and dynamic routes. Its account-id-plus-token mode is documented as needing **Workers AI Read and AI Gateway Run**, while learners' tokens are only verified for Run.
- **Task 1.1 is a spike.** If `createAI` works with a Run-only token, `gatewayModel` may switch to it with no spec change. Otherwise the table above stands.
- The proposal lists `agents` as a dependency only if the spike adopts it.
- **Spike result (task 1.1): the table above stands; `createAI` was not needed.** With a Run-only token and provider keys stored in the gateway, hand-built clients (vendor key header removed, `cf-aig-authorization` sent) worked for `openai/gpt-6-luna` (`/openai`, with `reasoningEffort`), `claude-haiku-5-5` (`/anthropic/v1`, thinking disabled and enabled), `@cf/google/gemma-4-26b-a4b-it` (`/workers-ai/v1`) and `openai/gpt-6-luna` through `/compat`. `cf-aig-cache-status` is readable on responses (`MISS`, then `HIT` on a repeat). Anthropic returns 401 `x-api-key header is required` until an Anthropic key is stored in the gateway. `agents` is not added.
- **Anthropic finding:** `claude-haiku-5-5` ignores `thinking: { type: "enabled", budgetTokens }` (SDK warning: budget-based thinking unsupported, adaptive used instead), so catalog `options()` for newer Anthropic models use `thinking: { type: "adaptive" }` plus `effort`.

### D4. Catalog entries and effort mapping

The static `models` record becomes `catalog: Record<modelId, CatalogEntry>`:

```ts
type CatalogEntry = {
  name: string;
  provider: "openai" | "anthropic" | "workers-ai";
  supportsTools: boolean;
  efforts: Effort[];          // subset of off|low|medium|high, [] = no control
  defaultEffort?: Effort;
  options(effort?: Effort): ProviderOptions | undefined;
  sendReasoning?: boolean;
  price?: Price;
};
```

`resolveModel(settings, id)` returns a uniform `ResolvedModel` (`{ model, supportsTools, efforts, defaultEffort, options, sendReasoning, price, telemetryId }`) for three kinds of model:
- **Catalog entries.**
- **The user's uncatalogued saved model:** tools on, no efforts, no price, `gateway-chat`.
- **Discovered Ollama models** (D5).

The route only ever sees a `ResolvedModel`.

How each provider maps effort (exact option names to be checked against the installed AI SDK provider versions while implementing):

| Provider | off | low / medium / high |
|---|---|---|
| OpenAI reasoning | lowest the model accepts (or not offered) | `reasoningEffort` of the same name |
| Anthropic | thinking disabled | thinking enabled with a token budget per level |
| Workers AI Gemma | no effort control | n/a |
| Ollama (thinking capability from `/api/show`) | `think: false` | `high` only: `think: true` (the provider takes a boolean) |

**Verified against the installed providers (task 1.3):**

| Provider (version) | Option | Accepted values |
|---|---|---|
| `@ai-sdk/openai` 4.0.102 | `providerOptions.openai.reasoningEffort` | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (which ones a model accepts varies; `off` maps to `none`) |
| `@ai-sdk/anthropic` 4.0.115 | `providerOptions.anthropic.thinking` | `{ type: "disabled" }`, `{ type: "enabled", budgetTokens }`, or `{ type: "adaptive", display? }` |
| `@ai-sdk/anthropic` 4.0.115 | `providerOptions.anthropic.effort` | `low`, `medium`, `high`, `xhigh`, `max`; newer models (for example `claude-opus-5`) are adaptive-only, and can disable thinking only up to `high` effort |
| `ollama-ai-provider-v2` 4.1.0 | `providerOptions.ollama.think` | **boolean only**; named levels (`"low"` and so on) are not accepted by this version |

- **Consequence for Ollama:** named levels can't be sent. Until the provider accepts levels, Ollama models offer `off` and `high` only (`think: false` / `true`), whatever levels `/api/show` reports.
- **Consequence for Anthropic:** budget-based `enabled` thinking and `adaptive` plus `effort` differ by model, so each catalog entry's `options()` picks one per model rather than sharing a budget table.

**Launch catalog:**
- `openai/gpt-6-luna`, at today's price, which carries over;
- `@cf/google/gemma-4-26b-a4b-it`;
- one or two Anthropic models.

### D5. Ollama discovery

- **Host:** `settings.ollamaHost`. In development only, when the user has none, the backend falls back to `OLLAMA_BASE_URL`. Only `http:` and `https:` URLs are accepted.
- **Listing:** `GET {host}/api/tags`, then `POST {host}/api/show` for each model, run in parallel with one shared 3-second `AbortSignal`. A model whose `/api/show` fails is listed with tools off and no effort control.
- **What it reads:** from `/api/show`, the capabilities (`tools`, `thinking`); from `/api/tags`, the parameter size and quantization.
- **Cache:** per isolate, keyed by host, for 60 seconds.
- **Models:** ids are `ollama/<name>`, created with `ollama-ai-provider-v2` at `{host}/api`. Telemetry id `ollama-chat`, no price.
- **The `local` guardrail tier is unchanged.** It still uses `OLLAMA_BASE_URL`, since it's an operator setting, not a per-user one.

### D6. `GET /api/models`

```json
{
  "models": [{ "id", "name", "provider", "source": "gateway|ollama",
               "supportsTools", "efforts", "defaultEffort",
               "details": { "parameterSize", "quantization" } }],
  "defaultModel": "…" | null,
  "gatewayConnected": true,
  "setupUrl": "https://ai-web.dev/…/settings/ai"
}
```

- `setupUrl` comes from a new var, `AI_SETTINGS_URL`.
- The chat route resolves models with the same code, so `/api/models` and `POST /api/chat` can't disagree about what is available.

### D7. Frontend

- **Data:** `useQuery(["models"])` fetches the list once per page load.
- **Model picker:** the existing `ModelSelector` moves into `PromptInputFooter`, grouped by provider and then "Local (Ollama)". Ollama entries get a hover card with size, quantization and capability badges.
- **Effort:** `PromptInputSelect` holds the effort levels and is hidden when the model has none.
- **Transport:** model and effort are kept in refs read by the transport's `body()`, the same way `modelRef` works today, so the resend after a confirmation carries both.
- **No models:** a setup message with a link to `setupUrl` replaces the empty state, and the submit button is disabled.
- **401 from any API call:** redirect to `/sign-in`, keeping the current URL.

### D8. Data reset

**Applied to production (2026-12-08) as `0004_clerk_owners.sql`:**
- deleted every row from `messages`, `chats`, `bug_reports` and `issue_tracker_tokens`;
- dropped `chats.token_total`.

**As built:** the file is no longer in the repo. A fresh database has no Access-era rows, and `token_total` is never created, so `0002_chats.sql` omits the column and nothing needs wiping. Wrangler tracks applied migrations by name and ignores an applied one whose file is gone (checked with `migrations list` and `apply`), so production keeps its record and its schema matches a fresh database's.

**Code removed:** the token-cap check, `CHAT_TOKEN_CAP` and the `local` owner fallback.

Old Workflow instances have no owner the new code recognizes. Their status reads return 404 once their `bug_reports` row is gone, which is acceptable for course data.

### D9. Guardrails `simple` tier

- The moderation call goes to `{gateway}/openai/moderations` with `cf-aig-authorization`, using the requesting user's gateway.
- The guardrail middleware is built per request with the resolved settings (it already is, inside the route).
- **No gateway** (an Ollama-only user): the regex check runs and moderation is skipped, with a log line. This is the existing fail-open path.

### D10. Evals and CI

- **CI user:** a dedicated user on the Clerk development instance, with gateway metadata pointing at a CI gateway.
- **Auth:** an API key for that user is stored as the `CLERK_EVAL_API_KEY` secret. The eval provider sends it as `Authorization: Bearer` on every call.
- **CI backend:** `.dev.vars` gets the dev instance's `CLERK_SECRET_KEY` and `CLERK_PUBLISHABLE_KEY`, and drops `AI_GATEWAY_TOKEN` and `OPENAI_API_KEY`.
- **Grader key stays:** promptfoo's LLM-as-judge grader still uses `OPENAI_API_KEY` in the evals package. That's the grader's key, not the Worker's, and it's out of scope.

### D11. Ollama-over-Tunnel guide (`docs/ollama-tunnel.md`)

The guide covers:
- **Quick tunnel:** `cloudflared tunnel --url http://localhost:11434 --http-host-header localhost:11434`. The host-header rewrite is there because Ollama rejects unknown hosts.
- **Origins:** `OLLAMA_ORIGINS` so the website's browser calls keep working.
- **Saving the host:** set the tunnel URL as the Ollama host in the website's AI settings.
- **Checking:** the model list in the chatbot.
- **Stopping the tunnel.**
- **Security warning:** anyone with the URL can use the Ollama instance.
- **Named tunnels:** an optional section, for learners who want a stable hostname.

## Risks / Trade-offs

- **[Learner tokens lack a permission a transport needs]** → D3 uses only the provider endpoints a Run token is verified for. `createAI` is adopted only after the spike proves a Run-only token works.
- **[Clerk Backend API rate limits or latency on every request]** → the 60-second per-isolate cache from D2. Its cost is that a rotated token can go unnoticed for up to 60 seconds, and an auth failure evicts the entry right away.
- **[The gateway token sits in Worker memory and could leak through errors or traces]** → gateway errors go through one mapping function that builds new messages and never echoes request headers. Telemetry records only the model id and effort. A test asserts the token is absent from the `/api/models`, chat-stream and saved-message payloads.
- **[A user-supplied Ollama host makes the Worker fetch an arbitrary URL]** → only http and https are allowed, with a 3-second timeout, and only the user's own requests trigger it. Workers have no private-network access, so the reach is the public internet. A learner can already make the Worker fetch URLs through MCP tools.
- **[A public Ollama tunnel can be abused]** → the guide warns about this and steers learners toward short-lived quick tunnels. A protected tunnel is a non-goal.
- **[Shared sessions let any `*.ai-web.dev` app's token reach the chatbot]** → `authorizedParties: [APP_URL]` rejects tokens minted for other origins.
- **[Session carry-over might not work locally]** → it's only promised on the production domain (spec). Locally, signing in once on `localhost:5173` is enough.
- **[Course data is lost]** → the user accepted this (proposal). Old conversations are course test data.

## Migration Plan

1. **Clerk dashboard:** add the chatbot's origins to both instances' allowed origins and redirect URLs if they aren't covered by the root domain. Create the CI user, set its gateway metadata through the website's AI settings on the dev instance, and create its API key.
2. **Worker secrets:** set `CLERK_SECRET_KEY` with `wrangler secret put`.
3. **Vars:** add `CLERK_PUBLISHABLE_KEY` and `AI_SETTINGS_URL`. Remove the `AI_GATEWAY_*`, `ACCESS_*` and `CHAT_TOKEN_CAP` vars.
4. **Database:** apply migration `0004` remotely.
5. **Deploy while Access still guards the hostname.** Sign in through Access, then Clerk, and check `/api/models`, a chat on each launch model, a bug report and an Ollama tunnel.
6. **Delete the Cloudflare Access application.** Confirm that a signed-out visitor gets the Clerk sign-in page and that `/oauth/client-metadata.json` is public.
7. **Clean up:** delete the old secrets (`OPENAI_API_KEY`, `AI_GATEWAY_TOKEN`) and the CI `AI_GATEWAY_TOKEN` secret. Add `CLERK_EVAL_API_KEY`.

**Rollback:**
- **Before step 6:** redeploy the previous version. Access is still in place, though conversations deleted by `0004` are not restored.
- **After step 6:** recreate the Access app (its AUD changes, so update `ACCESS_AUD`) and redeploy the previous version.

## Open Questions

- Prices for the launch catalog's Anthropic models. They're filled in from the vendor's pricing page during implementation; a missing price shows as "unknown", as the spec allows.
- Whether the 60-second credential cache should be shorter once real Clerk latency is measured. It's a constant, with no spec impact as long as it stays at or under 60 seconds.
