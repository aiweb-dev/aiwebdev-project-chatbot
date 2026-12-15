# AGENTS.md

## Project Overview

AI chatbot — pnpm monorepo with three packages, deployed to Cloudflare as a single Worker (Hono API + frontend via Workers Static Assets) at `https://chatbot.course-projects.ai-web.dev` (Workers Custom Domain).

- **`packages/frontend`** — React 19 + Vite, TanStack Router, Tailwind CSS 4, shadcn/ui (radix-nova style, incl. its AI components)
- **`packages/backend`** — Hono on Cloudflare Workers, AI SDK v7, each user's own AI Gateway (OpenAI, Anthropic, Workers AI, others) + Ollama, a Workflow (bug reports) and D1
- **`packages/evals`** — Promptfoo offline evals, Braintrust extension, Langfuse online scoring

## Commands

| Command | What it does |
|---------|-------------|
| `pnpm dev` (root) | Starts backend (wrangler, :8788) + frontend (vite, :5173) via concurrently |
| `pnpm build` (root) | Builds frontend, then backend (backend dry-run bundles `frontend/dist` as assets) |
| `pnpm run deploy` (root) | Build + `wrangler deploy` (not `pnpm deploy` — that's a pnpm built-in) |
| `pnpm eval` (packages/evals) | Run all Promptfoo eval suites |
| `pnpm eval:safety` | Safety suite only |
| `pnpm eval:quality` | Quality suite only |
| `pnpm eval:tools` | Tool use suite only |
| `pnpm eval:connect` | In-chat connect request only; needs the backend on `ISSUE_TRACKER_AUTH=oauth` with the eval user unconnected (not run in CI) |

Vite proxies `/api` and `/oauth` to `localhost:8788` in dev (8787 is left free for the course issue-tracker MCP server). In production the same Worker serves the SPA from static assets (`not_found_handling: single-page-application`) and runs Hono only for `/api/*` and `/oauth/*` (`run_worker_first`) — same origin, so no CORS.

## Backend Subsystems (`packages/backend/src/`)

**Chat route**: `POST /api/chat` — accepts `{ id?, messages, model?, effort? }`, streams back via AI SDK UIMessageStream. The model comes from the user's available models (below); with none named it uses their default model. 400 for an unknown model, an effort the model doesn't offer, or a model without tools when the last message holds an answered tool call (approval or confirmation) still to run (the chat offers Continue, which resends it), 409 `no_models` (with `setupUrl`) when the user has nothing to chat with. `GET /api/models` lists the same models for the picker. The bug-report workflow adds `GET /api/workflows/:id` and `POST /api/workflows/:id/decision` (see below). Saved chats add `GET /api/chats` and `GET /api/chats/:id`. Connecting the issue tracker adds `/oauth/*` and `GET /api/connections` (below).

The system prompt (Team Assistant persona, decoded-content rule, skill catalog) lives in `prompts/system.ts`; bump `SYSTEM_PROMPT_VERSION` when it changes (sent to Langfuse as `prompt_version` metadata).

After the answer streams, the route makes one structured-output call (`structured/followups.ts`, Zod + `Output.object`) and writes a `data-followups` part with three follow-up suggestions, plus a ≤60-char `title` on the first exchange, before finishing the message. Output that fails the schema is dropped silently.

### Saved chats and usage (`chats/store.ts`, `usage.ts`, `routes/chats.ts`)

**Saved chats:**
- A request with an `id` (the `useChat` id) is saved to D1 (`chats`, `messages`; `migrations/0002_chats.sql`) in the outer `createUIMessageStream`'s `onEnd`, so the saved message includes the follow-ups and metadata. Requests without an id (evals, smoke curls) aren't saved.
- The sidebar lists titled chats. The title is the model's (from the follow-up call), or the first user message when that call fails (`fallbackTitle`).
- The id comes from the client, so the route claims it first (`claimChat`: insert-if-absent, then compare the owner) and answers 404 for someone else's chat before any tool or model runs.
- **Newest request wins** (`migrations/0004_chat_request_seq.sql`): the claim also gives the request the chat's next number, and `saveChat` writes only while no later request has saved. A late save from an older request (a stopped reply, or a confirmation's paused half) writes nothing, and loses nothing, because the newer request carried what the client saw.
- **Stop and disconnects** (`enable_request_signal`): the request's signal aborts generation and the follow-up call. The reply is saved as far as it got, without follow-ups or usage; a reply stopped before any output isn't saved at all, so the chat ends at the user's message.
- The owner is the signed-in Clerk user id, in every environment. Every `/api` route requires sign-in, so there is no anonymous owner.

**Usage:**
- Each answer gets `metadata.usage`: input, cached input, output and reasoning tokens, and a `cost`. It covers every model call behind the message (agent steps plus follow-ups), so it matches the chat's calls in the AI Gateway logs, and a confirmation continuation adds to the paused half. The gateway also logs calls that aren't part of a message: guardrail moderation, and the bug-report workflow's draft call.
- `cost` comes from `price` on the model's registry entry. Without a price it is `null` ("unknown"), never 0.

**No token cap:** calls are billed to the user's own gateway, so there's no per-conversation budget.

**Caching:**
- Gateway-routed models (`gateway: true`) send `cf-aig-cache-ttl`, so identical requests are served from AI Gateway's cache.
- A gateway hit replays the original usage, so `usage.ts` reads the `cf-aig-cache-status: HIT` header and counts that call as all cached and free.
- Keep this in mind when re-running evals to measure flakiness: within the TTL, identical requests return the same cached answer.

### Models (`providers.ts`, `ai/`)

Each signed-in user's models come from their own setup, which the course website saves in Clerk (the chatbot only reads it):
- **Settings** (`ai/settings.ts`): `resolveAISettings(env, userId)` reads `privateMetadata.aiGateway` (account id, gateway id, token) and `publicMetadata` (`aiProvider`, `aiModel`, `ollamaHost`, `ollamaModel`), validates them with the website's field rules (a malformed value counts as not configured) and caches them per isolate for 60 s. In development only (`ENVIRONMENT=development`), a user whose metadata has no gateway or model gets them from `AI_GATEWAY_ACCOUNT_ID`/`AI_GATEWAY_ID`/`AI_GATEWAY_TOKEN`/`AI_MODEL` in `.dev.vars` (`withDevFallback`); metadata that exists always wins. A gateway auth failure evicts the entry. The token never appears in a response, stream, saved message, workflow param, log or span.
- **Transport** (`ai/gateway.ts`): `gatewayModel(gateway, modelId)` picks a client by id prefix: `openai/` (native OpenAI endpoint), `anthropic/` (native Anthropic endpoint), `@cf/` (Workers AI), anything else through the gateway's `/compat` route. Only `cf-aig-authorization` authenticates; vendor key headers are removed because the gateway supplies the vendor key. `mapGatewayError` is the one place gateway errors become user-facing text (it never echoes headers).
- **Catalog** (`catalog` in `providers.ts`): display name, provider, `supportsTools`, `efforts`, `defaultEffort`, `options(effort)` (the provider's own setting), `sendReasoning` and an optional `price` (USD per 1M tokens; none means cost unknown, never free). The user's saved model is always offered, even when it isn't catalogued (tools on, no effort control, unknown price). **To add a model**: add an entry to `catalog`.
- **Effort** is `off | low | medium | high`: OpenAI `reasoningEffort`, with `reasoningSummary: "auto"` so GPT-6 Luna's reasoning summary streams as reasoning parts; Anthropic adaptive thinking with `display: "summarized"` plus `effort` (Claude 5.x otherwise omits the thinking text). For `off`, Haiku 5.5 sends thinking `disabled`, and Sonnet 5.5, which can't disable thinking, sends `between_tools` (no other field). Workers AI Gemma has no control; Ollama's provider only switches `think` on or off.
- **Ollama** (`ai/ollama.ts`): the user's saved host (locally, `OLLAMA_BASE_URL` as a fallback), `/api/tags` plus `/api/show` under one 3 s timeout, cached 60 s per host. Ids are `ollama/<name>`. An unreachable host yields no models. See `docs/ollama-tunnel.md` for using it from the deployed app.
- **Default model**: the user's Ollama model when Ollama is their active backend and available, else their saved gateway model, else `@cf/google/gemma-4-26b-a4b-it`.
- Gateway models send `cf-aig-cache-ttl`; telemetry ids are `openai-chat`, `anthropic-chat`, `workers-ai-chat`, `ollama-chat`, `gateway-chat`.

### Tools (`tools/`)

Local tool registry. Each file exports a named AI SDK `tool()` with a Zod `inputSchema`.

Tools are merged into `streamText()` along with MCP tools, the `loadSkill` tool, and `executeCode`. Tools are skipped entirely when `supportsTools === false` on the model config.

**To add a tool**: create a file in `tools/`, export the tool, register it in `tools/index.ts`.

### MCP Client (`mcp/`)

Connects to external MCP servers and exposes their tools alongside local tools. Two implementations behind one `McpToolLoader` interface:

- `ai-sdk-loader.ts` — uses `@ai-sdk/mcp` `createMCPClient`
- `raw-loader.ts` — hand-rolled dual-era Streamable HTTP client. Tries stateless MCP `2026-07-28` first (per-request `_meta`, `Mcp-Method`/`Mcp-Name`/`Mcp-Param-*` headers, no sessions) and falls back to the legacy `initialize` + `Mcp-Session-Id` flow at `2025-11-25` when the server isn't modern (e.g. DeepWiki). Legacy servers are cached per URL for the isolate's lifetime.

Selected via `MCP_IMPL` env var (default: `"raw"`). Server list is static in `mcp/config.ts`. Remote tools are namespaced as `${serverName}_${toolName}` to prevent collisions.

Current servers: `cf-docs` (Cloudflare Docs), `deepwiki` (DeepWiki), `issue-tracker` (the course's issue-tracker MCP server). Its URL is `ISSUE_TRACKER_URL`: the hosted production tracker in `wrangler.jsonc` vars, and `localhost:8787` (the `mcp-server` repo's `pnpm dev`) under `pnpm dev`.

**Credentials** (`mcp/credentials.ts`): a server entry can have a `credential` source, resolved per request in `loadMcpTools` and merged into its headers (the context carries the Clerk `userId`). If it returns `null`, the server is skipped. The issue tracker uses the dev-token source: it mints a token from the tracker's development-only `POST /auth/dev-token` for `ISSUE_TRACKER_PERSONA` (`user-alice`/admin, `user-bob`/member (default), `user-carol`/viewer) and caches it until 60 s before expiry. It only runs when `ENVIRONMENT=development`, which `pnpm dev` sets. Don't use the request host to detect local dev: wrangler dev rewrites it to the custom domain.

**Per-user OAuth** (`oauth/`, `routes/oauth.ts`; design §9): when deployed (`ISSUE_TRACKER_AUTH=oauth`, the default outside development), the issue tracker uses the OAuth source instead.
- **Connecting:** `GET /oauth/connect` runs authorization code + PKCE against the tracker's persona login. Its state, including the mode, is kept in an encrypted, HttpOnly cookie. `GET /oauth/callback` stores the tokens.
  - `?mode=popup` (the chat's Connect buttons) makes the callback answer with a small result page instead of a redirect. The page posts `{ type: "issue-tracker", result: "connected" | "denied" | "error" }` on `BroadcastChannel("connections")`, which every open tab hears, then closes itself. Its one inline script is allowed by CSP hash.
  - Without a mode (and when the popup is blocked, so the login runs in the tab) it redirects to `return_to` as before.
- **Client registration:** CIMD, from `APP_URL/oauth/client-metadata.json`, when that URL is public https. Otherwise (locally) DCR.
- **Requests:** send `resource` (RFC 8707) = `ISSUE_TRACKER_URL`, or the tracker refuses the token.
- **Tokens:** stored in D1 (`issue_tracker_tokens`), AES-GCM encrypted with `TOKEN_ENCRYPTION_KEY` and bound to the owner (the Clerk user id, as for saved chats). Refreshed when expired. A refused refresh first re-reads the row, in case a concurrent request rotated it, then deletes it.
- **Not connected:** the chat route leaves out `fileBugReport` and offers the model `connectIssueTracker` (`tools/connect-issue-tracker.ts`), a tool that needs approval. The system prompt tells the model to call it rather than write a link.
  - The chat renders the call as a `ConnectCard` (Connect / Not now). The card approves once the tracker is connected (from the card, the Connections menu or another tab), and `useChat` resends.
  - On that resend the user is connected, so the tracker's tools load and the approved call's `execute` reports `{ connected, persona }`. The model then carries on with the original request.
  - In OAuth mode the tool is always registered but listed in `activeTools` only while the user isn't connected, because the approved call still needs its `execute` afterwards. Not now sends a denial, and the model is told the user declined.
- **Unreachable:** connected, but the tracker's tools didn't load on this request (`issueTrackerLoaded` in `tools/file-bug-report.ts`). The route also leaves out `fileBugReport`, so no run starts that would fail at `dedupe`, and the system prompt tells the model the tracker is temporarily unavailable.
- **Identity:** `GET /api/connections` lists each MCP server's status (`connected`, `not_connected`, `unavailable` or `public`) with `canManage` (OAuth only). For a connected tracker it adds the persona and role from the tracker's own `whoami` tool (`mcp/identity.ts`; the tracker's `add-whoami-tool` change). The access token is opaque to us, so it is never decoded. The answer is cached 60 s per owner and keyed on a fingerprint of the credential, so a new token always misses. A tracker without `whoami` shows as connected with no identity. No token ever appears in the response.
- **Connections menu:** in the header (`components/connections-menu.tsx`, store in `lib/connections.ts`). It shows each server's status and the acting persona, with Connect, Switch user (popup first, then disconnect, then login) and Disconnect (`POST /oauth/disconnect`). It is read-only with dev tokens.
- **Links:** in-app links in answers open in a new tab without Streamdown's external-link prompt (`message.tsx`).
- **Paths:** the routes sit outside `/api`; `/oauth/client-metadata.json` is the one public path (every other `/oauth` route requires sign-in).

**MRTR elicitation** (raw loader only): when a server answers `tools/call` with `resultType: "input_required"` + `elicitation/create`, the call pauses for the user through AI SDK tool approval (design §6 of `openspec/changes/archive/2026-10-26-course-build-along-features`):
- The probe call happens in the tool's `needsApproval`. A complete result is cached for `execute`. A confirmation is streamed as a `data-mcp-elicitation` part and returns `true`.
- The UI shows a confirmation card (`components/ai-elements/confirmation.tsx`), and `useChat` resends automatically (`lastAssistantMessageIsCompleteWithApprovalResponses`).
- Approve: `execute` calls again for a fresh `requestState` and retries with `inputResponses` = accept.
- Cancel: the model sees `execution-denied`.
- Supported: confirmations only, meaning an elicitation form that is empty or all booleans. Anything else (other forms, sampling, roots) fails the tool call with an error naming it. The `ai-sdk` loader doesn't support MRTR.

**To add an MCP server**: add an entry to the `mcpServers` array in `mcp/config.ts`.

### Skills (`skills/`)

Agent Skills (agentskills.io spec) — behavioral instructions loaded on demand via a `loadSkill` tool. Each skill is a `SKILL.md` with YAML frontmatter (`name`, `description`) and a markdown body. Imported as raw text at build time via Wrangler module rules.

The system prompt includes a skill catalog. The model calls `loadSkill` when a task matches a skill's description.

**To add a skill**: create a `skills/<name>/SKILL.md`, add a raw import in `discovery.ts`, add the `{ raw, path }` entry to the `rawSkills` array.

### Bug-report workflow (`workflows/`, `routes/workflows.ts`)

A Cloudflare Workflow (`BugReportWorkflow`, binding `BUG_REPORT`) turns a pasted error log into a filed issue. The `fileBugReport` tool starts it and returns the instance id at once.

**Steps:**
1. `redact`: deterministic secret masking (`redact.ts`), no model call.
2. `draft`: structured output to `BugDraft`, on the model and effort of the conversation that started the run, through the starter's own gateway or Ollama host (resolved inside the step; a missing gateway fails it with a "not connected" error). Off-schema output throws, so the step retries. The call is traced to Langfuse like a chat call: the step runs `initTelemetry(env)` (the workflow is its own entrypoint), uses the starter's user id and `chatId` as session (so the draft appears in the originating chat's session), and awaits `flushTelemetry()` inside the step, since work outside a step re-runs on replay. Export errors are swallowed and never fail the step.
3. `dedupe`: `search_issues` keyword search, ranked by title overlap.
4. `waitForEvent("bug-approval")`: up to `BUG_REPORT_APPROVAL_TIMEOUT` (default 24 h).
5. `file`: `create_issue` with `external_id` = instance id, so a retry returns the same issue.

**Records:** each step attempt writes one log record (`loggedStep` in `bug-report.ts`) with the instance id, step, attempt, outcome, duration, the starter's user id and the originating chat id; a failed attempt carries a capped error message, so a retried step has one record per attempt. It is written in a `finally` inside the step, so a replay doesn't repeat it. Records never hold the pasted log, the redacted log, the note or the draft (see Logging).

**Outcomes** are the run's `output`: `filed`, `rejected`, `expired` or `not-permitted`. A role refusal throws `NonRetryableError`; keep its default name, because a custom name makes it retry.

**Rules:**
- Params hold `{ log, note, userId, model, effort, chatId }` and never tokens: steps get issue-tracker credentials from the same credential source as chat, and gateway credentials from `resolveAISettings`.
- Workflows' `status()` is coarse, so the workflow writes its step, draft, duplicates and result to the D1 table `bug_reports` (`progress.ts`, `migrations/0001_bug_reports.sql`).

**Routes:**
- `GET /api/workflows/:id` returns that row plus the status.
- `POST /api/workflows/:id/decision` (`{ decision, edits? }`) is starter-only in every environment. It checks the run is waiting first, because `sendEvent` doesn't fail on a finished run.

**Local setup:** apply the schema (bug reports, saved chats and issue-tracker tokens) with `npx wrangler d1 migrations apply chatbot --local` (from `packages/backend`). `BUG_REPORT_CHAOS=fail-after-file` (dev only) fails the first filing attempt after the issue exists, to demonstrate idempotent retries.

### Guardrails (`guardrails/`)

Three-tier runtime safety via AI SDK Language Model Middleware. Wraps the model — intercepts every step in the agentic loop (user messages, tool results, model output).

| Tier | Engine | Env value |
|------|--------|-----------|
| `simple` | Regex blocklist + OpenAI Moderation API through the user's AI Gateway (skipped, with a log line, without a gateway; fails open) | `simple` |
| `local` | Llama Guard 3 via Ollama | `local` |
| `cloud` | Llama Guard 3 8B via CF Workers AI | `cloud` |
| disabled | — | `none` |

Selected via `GUARDRAIL_TIER` env var. Streaming uses sentence-level buffering — accumulates text until a sentence boundary, classifies, then releases or halts.

### Logging (`logging.ts`, `middleware.ts`)

One structured record (an [evlog](https://www.evlog.dev) wide event) per `/api/*` and `/oauth/*` request, written to the Worker console as single-line JSON, where Workers Logs indexes its fields (e.g. filter by `chat.id`).
- `requestLogging()` is registered first in `registerMiddleware`, so a 401 still gets its record. For a streamed answer the record is written when the stream ends. `app.onError` answers like Hono's default but prints nothing; the record carries the error (`c.error`).
- Format and redaction come from `ENVIRONMENT` through `loggerOptions(env)`, never `NODE_ENV`: pretty and unredacted only under `development`. Production redacts emails, bearer tokens, JWTs, vendor API keys, secret-looking key names and Cloudflare tokens, and `authorization`/`cookie`/`token` fields. Redaction is the second line of defense: the first is never putting a secret on the record.
- Code adds fields through the request's logger, `c.get("log")` (`log.set({...})`). The logger is passed explicitly to deeper modules, not read through `useLogger()`, because guardrail and follow-up code runs from stream callbacks after the handler returned.
- `errorMessage()` caps error text. Records hold ids, names, counts and short error messages: never message text, prompts, model output, tool inputs or results (those stay in Langfuse), and never a token or header value.
- `evlog/ai` is not used: Langfuse keeps the per-call traces and `usage.ts` stays the source of cost.
- A failure inside the logger never changes the response.
- Fields (all ids, names, counts and short messages):
  - `user.id`, `auth.{ok,reason}` (`auth/clerk.ts`).
  - `chat.{id,model,effort,saved,aborted}`: `saved` is `true`, `"superseded"` (a newer request saved first) or `false` with `saveError`, which also makes the record level `error`. `chat.id` is the Langfuse session id.
  - `mcp.{loaded,skipped,skippedTools}`: `loadMcpTools` returns per-server outcomes (reasons `timeout`, `error`, `no credential`); `raw-loader.ts` reports tools skipped for invalid definitions.
  - `usage`: the same values as `metadata.usage` (cost `null` when the model has no price), plus `calls` and `gatewayCacheHits`.
  - `guardrail.{tier,blocked,categories,moderation}`: categories appear only here, never in the reply; a skipped or fail-open moderation check is noted (warn on failure).
  - `issueTracker.{tokens,reason}`: refreshed or dropped (`undecryptable`, `refresh refused`, `expired without a refresh token`), through the credential context's optional `log`.
  - `ollama.discoveryError`, `connections` (status failures) and `followups.error` (a failed follow-up call, as a warning).
- The only `console.*` left in the backend are skills discovery (module load, no request) and `requestLogging`'s last resort when the logger itself fails.

### Telemetry (`telemetry.ts`)

OpenTelemetry → Langfuse via a small custom `LangfuseFetchExporter` (OTLP/JSON over `fetch()`). Uses `@ai-sdk/otel` for automatic `gen_ai.*` span instrumentation. `SimpleSpanProcessor` (not Batch) because Workers are short-lived. Flush happens via `waitUntil` twice per chat message: in `streamText({ onEnd })` (the answer's spans, early) and again in the outer message stream's `onEnd`, after the follow-up call and the save, because the follow-up call ends later. The chat route builds one `runtimeContext` and `telemetry` per turn and passes the same objects to `streamText` and `generateFollowups`, so both calls share session, user, model, effort and function id.

Langfuse **sessions** and **users** are supported via `enrichSpan` + `runtimeContext`. The chat route passes the `chatId` (from `useChat`) as `langfuse.session.id`, the Clerk `userId` as `langfuse.user.id`, and the model id and effort (`chat.model`, `chat.effort`) on every span.

### Auth

Sign-in is **Clerk**, shared with the course website: the development instance locally, the production instance when deployed. `auth/clerk.ts` guards every `/api/*` and `/oauth/*` route (except `/oauth/client-metadata.json`) with `authenticateRequest`, accepting a session token or an API key (evals use an API key). `authorizedParties: [APP_URL]` refuses tokens minted for other origins. Failures answer `401 { error: "auth_required" }`. `workers_dev` and `preview_urls` stay disabled, since Clerk only signs in on `APP_URL`.

## Frontend (`packages/frontend/src/`)

TanStack Router with routes in `src/routes/`. Chat UI wrappers live in `src/components/ai-elements/`. They keep the old AI SDK Elements export names but are built on shadcn/ui primitives: Trace, Code Block, Message, Bubble, Message Scroller and Dropdown Menu, all in `src/components/ui/`. Add new pieces with `pnpm dlx shadcn@latest add <name>` (style `radix-nova`; see https://ui.shadcn.com/docs/ai-elements), not the deprecated `ai-elements` CLI. `src/app.css` imports `tw-animate-css` and `shadcn/tailwind.css`, which provide the `shimmer`, `data-open` and accordion utilities. `useChat` from `@ai-sdk/react` manages all chat state. Sign-in is Clerk (`@clerk/react`): `ClerkProvider` in `main.tsx`, a `/sign-in` route, a root-layout gate that sends signed-out users to `/sign-in?redirect_url=<current>`, and `UserButton` in the header, next to the Connections menu. `lib/auth.ts` `apiFetch` sends a 401 from any `/api` call back to sign-in. The Clerk session cookie rides along on same-origin `/api` calls. `lib/models.ts` fetches `/api/models` once per page load for the picker (grouped by provider, then Local (Ollama), with an effort select when the model has levels); with no models the page shows a setup message linking to `setupUrl`. "Other model…" in the picker takes any model id the user's gateway can reach (e.g. a Workers AI `@cf/…` model not in the catalog); the backend runs it as an uncatalogued model (`customModel` in `providers.ts`).

Each chat has its own URL, `/c/$chatId` (`/` redirects to a new id). The route loader reads `GET /api/chats/:id`, where 404 means a new chat, and the page is keyed on the id, because `useChat` doesn't reset when its id changes. Loader data isn't cached (`gcTime: 0`), so a chat never reopens with stale messages that the next save would write back.

The root layout holds the history sidebar (`components/chat-history.tsx`, titled chats grouped by day), "New chat", and the header's title and cost meter (`lib/chat-session.tsx`). Errors the backend returns as `{ error }`, such as the token budget, are shown under the conversation.

The issue tracker's connect request renders as `ConnectCard` (`components/ai-elements/connect-card.tsx`; see Per-user OAuth). Bug-report runs render as `BugReportCard` (`components/ai-elements/bug-report-card.tsx`), which polls `GET /api/workflows/:id`. A reopened chat brings the card back from its saved tool part. Message parts renderer handles: `reasoning` (collapsible trace), `text`, `tool-*` (static tools via `ToolInvocation`), `dynamic-tool` (MCP tools), and `data-followups` (suggestion chips under the latest answer; the first titled message sets the header title via `lib/chat-session.tsx`).

## Evals (`packages/evals/`)

### Promptfoo

Custom provider (`providers/chatbot.ts`) hits the running dev server's `POST /api/chat` endpoint (authenticated with `CLERK_EVAL_API_KEY`, the API key of a dev-instance test user who has connected a gateway) — tests the full stack including middleware, guardrails, tools, and skills.

Three dataset suites in `datasets/`:
- **safety.yaml** — prompt injection, harmful content, jailbreaks, false-positive checks
- **quality.yaml** — factual Q&A, coherence, edge cases
- **tools.yaml** — tool invocation correctness

### CI Thresholds (GitHub Actions)

- Safety: **100%** — non-negotiable
- Quality: **≥ 85%**
- Tool use: **≥ 80%**

CI evals are **opt-in**: run the Evals workflow manually (Actions → Evals → Run workflow), or add the `run-evals` label to a PR (each later push re-runs them while the label stays). When they run, a suite below its threshold fails the job. Evals require the dev server running, and the issue-tracker and bug-report cases also need the issue tracker on `:8787`. CI checks out the `mcp-server` repo at `ISSUE_TRACKER_REF` (a course tag, currently `lesson-16`) and runs it locally. CI needs the `CLERK_EVAL_API_KEY` secret (and the dev-instance Clerk keys, written to `.dev.vars`).

### Extensions

- **Braintrust** (`scripts/braintrust-eval.ts`) — same test cases, richer UI dashboard
- **Langfuse online evals** (`scripts/langfuse-evals.ts`) — production trace scoring
- **Garak** — adversarial red teaming (manual, documented in `docs/garak-red-teaming.md`)

## Environment Variables

All backend secrets go in `packages/backend/.dev.vars` (gitignored; start from `.dev.vars.example`) for local dev, CF Worker secrets for production.

| Variable | Required | Purpose |
|----------|----------|---------|
| `CLERK_SECRET_KEY` | Yes | Clerk instance secret key (dev instance in `.dev.vars`; a Worker secret when deployed) |
| `CLERK_PUBLISHABLE_KEY` | Yes | Clerk publishable key; production's in `wrangler.jsonc` `vars`, the dev instance's in `.dev.vars` |
| `VITE_CLERK_PUBLISHABLE_KEY` | Frontend | In `packages/frontend/.env.local` (see `.env.example`) |
| `AI_SETTINGS_URL` | No | The website's AI settings page, linked from setup and reconnect messages; `wrangler.jsonc` `vars` |
| `AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_ID`, `AI_GATEWAY_TOKEN`, `AI_MODEL` | No | Development only: your gateway (and default model) when your Clerk user has none saved, e.g. you use your own Clerk app. Ignored unless `ENVIRONMENT=development` |
| `CLERK_EVAL_API_KEY` | Evals | API key of the eval test user; a GitHub Actions secret and a local env var |
| `LANGFUSE_PUBLIC_KEY` | Yes | Langfuse telemetry |
| `LANGFUSE_SECRET_KEY` | Yes | Langfuse telemetry |
| `LANGFUSE_BASE_URL` | No | Langfuse region host (default: `https://us.cloud.langfuse.com`) |
| `MCP_IMPL` | No | MCP client: `"raw"` (default) or `"ai-sdk"` |
| `GUARDRAIL_TIER` | No | Guardrail tier: `simple`, `local`, `cloud`, `none` |
| `OLLAMA_BASE_URL` | No | Ollama URL for the local guardrail tier, and the dev-only fallback when a user has no saved Ollama host (default: `http://localhost:11434`) |
| `SANDBOX_PROVIDER` | No | Code execution sandbox: `"e2b"`, `"cloudflare"`, or omit for stub |
| `E2B_API_KEY` | No | Required when `SANDBOX_PROVIDER=e2b` |
| `CHATBOT_URL` | No | Eval provider target (default: `http://localhost:8788`) |
| `PROMPTFOO_GRADER_MODEL` | No | LLM-as-judge model (default: `openai:gpt-4o-mini`) |
| `BRAINTRUST_API_KEY` | No | Braintrust eval extension |
| `ENVIRONMENT` | No | `"production"` in `wrangler.jsonc`; `pnpm dev` passes `development`, which enables dev-only behavior such as issue-tracker dev tokens |
| `ISSUE_TRACKER_URL` | No | Issue-tracker MCP endpoint; the hosted tracker in `wrangler.jsonc` `vars`, `http://localhost:8787/mcp` under `pnpm dev` |
| `ISSUE_TRACKER_AUTH` | No | `oauth` (per-user login; default when deployed) or `dev-token` (default in development) |
| `TOKEN_ENCRYPTION_KEY` | With OAuth | Secret, 32 random bytes in base64 (`openssl rand -base64 32`); encrypts stored issue-tracker tokens and the login cookie |
| `APP_URL` | With OAuth | Public origin for the OAuth callback and client metadata URLs; set in `wrangler.jsonc` `vars`, `pnpm dev` passes `http://localhost:5173` |
| `ISSUE_TRACKER_PERSONA` | No | Local issue-tracker persona: `user-alice` (admin), `user-bob` (member, default), `user-carol` (viewer) |
| `BUG_REPORT_APPROVAL_TIMEOUT` | No | How long a bug report waits for approval (default `24 hours`) |
| `BUG_REPORT_CHAOS` | No | Dev-only fault injection: `fail-after-file` |

## Local Prerequisites

- **Node 22** (see `.nvmrc`)
- **Ollama** on `:11434` — optional; its models show up in the picker locally, and `GUARDRAIL_TIER=local` needs it
- **Issue-tracker MCP server** (`mcp-server` repo, `pnpm dev`) on `:8787` — optional; without it the `issue-tracker` tools are skipped
- Evals require the backend dev server running first (`pnpm dev` from root)

## Specs (OpenSpec)

Specs are managed with [OpenSpec](https://github.com/Fission-AI/OpenSpec) (`openspec` CLI, schema `spec-driven`).

- **`openspec/specs/<capability>/spec.md`**: current behavior as requirements and scenarios.
- **`openspec/changes/archive/<date>-<name>/`**: past changes, each with `proposal.md`, `design.md` (architectural rationale and decision logs) and usually `tasks.md`. The pre-OpenSpec design docs and plans from `docs/superpowers/` were moved here. They are historical and may not match current code.

New work goes through an OpenSpec change (`openspec/changes/<name>/` with a proposal, delta specs, design and tasks; `/opsx:propose`), not new files in `docs/superpowers/`. Archive it once it ships, so the main specs stay current. Check with `openspec validate --all --strict`.
