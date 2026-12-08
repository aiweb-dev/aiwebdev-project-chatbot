# Chatbot API Backend

Hono + Cloudflare Workers backend with AI SDK v7, multi-provider model support, MCP tool federation, agent skills, three-tier guardrails, sandboxed code execution, and Langfuse observability via OpenTelemetry.

## Prerequisites

- [Node.js](https://nodejs.org/) v22+ (see `.nvmrc`)
- [pnpm](https://pnpm.io/)
- A [Cloudflare account](https://dash.cloudflare.com/sign-up)
- An [OpenAI API key](https://platform.openai.com/api-keys)
- A [Langfuse account](https://cloud.langfuse.com) (US region)
- (Optional) [Ollama](https://ollama.com) on `:11434` — your local models appear in the model picker when running locally, and `GUARDRAIL_TIER=local` uses it
- (Optional) [E2B API key](https://e2b.dev) — for sandboxed code execution

## Local Development

### 1. Install dependencies

From the monorepo root:

```bash
pnpm install
```

### 2. Configure environment variables

Copy the example file to `packages/backend/.dev.vars` (gitignored) and fill in your keys:

```bash
cp .dev.vars.example .dev.vars
```

`.dev.vars.example` lists every variable the backend reads, with comments. At minimum set `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` (your Clerk **development** instance, the same one the course website uses), `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`. The frontend needs `VITE_CLERK_PUBLISHABLE_KEY` in `packages/frontend/.env.local` (see `.env.example` there).

Hosted models run on **your own Cloudflare AI Gateway**, not on keys held by the app. Connect it once in **AI settings** on the course website (account id, gateway id and a gateway token); the chatbot reads it from your Clerk account, so there is no `OPENAI_API_KEY` or gateway token to configure here. You sign in to the chatbot with the same Clerk account. For local development, create a user on the development instance and save its AI settings through the website running against that instance.

Get your Langfuse keys from: **Langfuse Dashboard → Settings → API Keys**

### 3. Start the dev server

```bash
pnpm --filter backend dev
```

The API runs at `http://localhost:8788`.

### 4. Test

```bash
curl -X POST http://localhost:8788/api/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","parts":[{"type":"text","text":"Hello"}]}]}'
```

After a successful request, check your [Langfuse dashboard](https://us.cloud.langfuse.com) — you should see a trace with:
- Model: the one you chose in the picker, for example `openai/gpt-6-luna`
- Non-zero input/output token counts
- Prompt and completion content

## Deploy to Cloudflare Workers

### Step 1: Authenticate with Cloudflare

If you haven't already, log in to Cloudflare via Wrangler:

```bash
npx wrangler login
```

This opens a browser window for OAuth. Once authenticated, Wrangler stores your credentials locally.

### Step 2: Set production secrets

Secrets are encrypted and stored by Cloudflare — they're never in your code or config files. Run from `packages/backend`:

```bash
# Required — run each command and paste the key value when prompted:
npx wrangler secret put CLERK_SECRET_KEY   # the production Clerk instance's secret key
npx wrangler secret put LANGFUSE_PUBLIC_KEY
npx wrangler secret put LANGFUSE_SECRET_KEY
# Encrypts stored issue-tracker tokens; paste the output of `openssl rand -base64 32`:
npx wrangler secret put TOKEN_ENCRYPTION_KEY

# Required while SANDBOX_PROVIDER="e2b" (otherwise executeCode returns an error):
npx wrangler secret put E2B_API_KEY

# Optional — only if your Langfuse project is not in the US region:
npx wrangler secret put LANGFUSE_BASE_URL   # e.g. https://cloud.langfuse.com
```

Non-secret config (`MCP_IMPL`, `SANDBOX_PROVIDER`, `GUARDRAIL_TIER`, `APP_URL`, `CLERK_PUBLISHABLE_KEY`, `AI_SETTINGS_URL`) is set via `vars` in `wrangler.jsonc`. `.dev.vars` is **not** uploaded on deploy.

To verify secrets are set:

```bash
npx wrangler secret list
```

### Step 3: Review `wrangler.jsonc`

The app ships as a **single Worker**: the Vite build in `packages/frontend/dist` is served via [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/), and only `/api/*` and `/oauth/*` invoke the Hono app.

```jsonc
"assets": {
  "directory": "../frontend/dist",
  "binding": "ASSETS",
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*", "/oauth/*"]
}
```

Key points:
- **`assets`** — static files are served without invoking the Worker (free, no CPU time). Unknown paths fall back to `index.html` so client-side routes work on refresh. `run_worker_first` sends `/api/*` and `/oauth/*` to Hono instead of the SPA fallback.
- **Same origin** — frontend and API share a hostname, so no CORS config is needed and the Clerk session cookie covers both.
- **`workers_dev: false` / `preview_urls: false`** — the custom domain is the only public origin. Clerk accepts sessions only for `APP_URL` (`authorizedParties`), so a `*.workers.dev` or preview URL can't sign in.
- **`nodejs_compat`** is required — the OTel packages use Node APIs (`Buffer`, `process.hrtime`) that this flag polyfills in Workers.
- **`compatibility_date`** — must not exceed what the installed Wrangler's `workerd` supports (`wrangler dev` errors if it does). Bump it alongside Wrangler upgrades.
- **`ai` binding** — provides the `AI` binding for the `cloud` guardrail tier (Llama Guard via Workers AI).
- **`GUARDRAIL_TIER`** defaults to `simple` in production. `local` cannot work deployed (no Ollama at the edge).
- **`rules`** — the `Text` rule for `**/*.md` enables raw-importing SKILL.md files at build time.
- **`observability.enabled`** turns on Workers Logs only. There is deliberately no `observability.traces` — Workers native tracing creates a separate trace tree from `@opentelemetry/api`, which would send Langfuse disconnected duplicate traces.

### Step 4: Authentication (Clerk)

The chatbot signs users in with [Clerk](https://clerk.com), using the same Clerk instances as the course website: the **development** instance locally, the **production** instance when deployed. On `*.ai-web.dev` a website session carries over; the chatbot also has its own `/sign-in` page.

Every `/api/*` and `/oauth/*` route requires a Clerk session token or API key (`auth/clerk.ts`, `authenticateRequest` with `acceptsToken: ["session_token", "api_key"]`), except `/oauth/client-metadata.json`. `authorizedParties: [APP_URL]` refuses tokens minted for other origins. Anything else gets `401 { "error": "auth_required" }`. The Clerk `userId` owns chats, issue-tracker tokens and bug reports, and labels Langfuse traces (`langfuse.user.id`).

Setup for a new deployment: add the chatbot's origin to the Clerk instance's allowed origins and redirect URLs if the root domain doesn't cover it, set `CLERK_PUBLISHABLE_KEY` in `wrangler.jsonc` `vars`, set the `CLERK_SECRET_KEY` secret, and build the frontend with the production `VITE_CLERK_PUBLISHABLE_KEY`.

### Step 5: Deploy

First apply any new D1 migrations to the production database (from `packages/backend`). Every chat request reads the `chats` and `issue_tracker_tokens` tables, so deploying before they exist breaks chat:

```bash
npx wrangler d1 migrations apply chatbot --remote
```

Then, from the repo root:

```bash
pnpm run deploy
```

This builds the frontend, then the backend, then runs `wrangler deploy`. Use `pnpm run deploy`, not `pnpm deploy` — the latter is pnpm's built-in workspace-deploy command.

Wrangler outputs the production URL:

```
Uploaded chatbot (x.xx sec)
Deployed chatbot triggers (x.xx sec)
  chatbot.course-projects.ai-web.dev (custom domain)
```

The first deploy creates the DNS record and certificate for `chatbot.course-projects.ai-web.dev`; allow a few minutes before the hostname serves over HTTPS.

Other course projects follow the same pattern: each Worker gets its own `<project>.course-projects.ai-web.dev` custom domain, so each is a separate origin (cookies, storage and auth sessions stay isolated).

Ollama models are reachable from the deployed chatbot only through a tunnel; see [docs/ollama-tunnel.md](../../docs/ollama-tunnel.md).

### Step 6: Verify in Langfuse

1. Send a request to your production endpoint
2. Open [Langfuse US dashboard](https://us.cloud.langfuse.com)
3. Navigate to **Traces** — you should see a trace for each request
4. Click into a trace to verify:
   - **Model:** the model you picked (for example `openai/gpt-6-luna`), and `chat.effort`
   - **Input tokens:** non-zero count
   - **Output tokens:** non-zero count
   - **Prompt/Completion:** visible (unless disabled via `recordInputs`/`recordOutputs`)

## API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `POST /api/chat` | POST | Accepts `{ id?, messages, model?, effort? }`, streams back via AI SDK UIMessageStream. With an `id`, the chat is saved under it (the caller's own only; 404 otherwise). 400 for an unknown model or unsupported effort, 409 `no_models` when the user has nothing to chat with |
| `GET /api/models` | GET | The signed-in user's available models (id, name, provider, tools, effort levels, details), the default model, whether a gateway is connected and the AI settings URL. Never the token |
| `GET /api/chats` | GET | The caller's titled chats, most recent first (history sidebar) |
| `GET /api/chats/:id` | GET | One chat with its messages; 404 for a missing chat or another user's |
| `GET /api/workflows/:id` | GET | A bug-report run's status, current step, draft, duplicates and result |
| `POST /api/workflows/:id/decision` | POST | `{ decision: "approve" \| "reject", edits? }` for a run waiting for approval (starter only, in every environment) |
| `GET /oauth/client-metadata.json` | GET | The OAuth Client ID Metadata Document the issue tracker fetches (public: the one path that needs no sign-in) |
| `GET /oauth/connect` | GET | `?return_to=/c/<id>`: starts connecting the issue tracker (authorization code + PKCE), redirecting to its persona login |
| `GET /oauth/callback` | GET | Finishes the login, stores the encrypted tokens, and returns to `return_to` |
| `POST /oauth/disconnect` | POST | Deletes the caller's issue-tracker tokens |

Models come from the signed-in user's own setup (`providers.ts`, `ai/`):

- **Gateway models** use the gateway saved in the user's Clerk account. Ids follow the gateway's naming: `openai/gpt-6-luna`, `anthropic/claude-sonnet-5-5`, `@cf/google/gemma-4-26b-a4b-it`. Known vendors are called through their native gateway endpoints (so reasoning effort and thinking apply); other `provider/model` ids use the provider-neutral route. The catalog (`catalog` in `providers.ts`) lists display name, tool support, effort levels and an optional price; to add a hosted model, add an entry. The user's saved model is always offered, even uncatalogued.
- **Ollama models** (`ollama/<name>`) are discovered from the user's Ollama host (`ai/ollama.ts`; locally it falls back to `OLLAMA_BASE_URL`). Thinking models offer `off` and `high`.
- **Default model** when a request names none: the user's Ollama model if Ollama is their active backend and available, else their saved gateway model, else `@cf/google/gemma-4-26b-a4b-it`.
- **Effort** (`off`, `low`, `medium`, `high`) maps to each provider's own setting: OpenAI `reasoningEffort`, Anthropic adaptive thinking plus `effort`, Ollama `think`.

## Saved Chats and Usage

Conversations are saved in D1 (`chats`, `messages`; `migrations/0002_chats.sql`), keyed by the `useChat` id and owned by the Clerk user. The chat route saves when its stream ends, follow-ups and usage included. The frontend gives each chat a URL (`/c/<id>`) and lists titled chats in a sidebar.

Every answer carries its usage as message metadata: input, cached input, output and reasoning tokens, plus an estimated cost. This covers every model call behind the answer (agent steps plus the follow-ups call), so it lines up with the chat's calls in the AI Gateway logs. The gateway also logs calls that aren't part of a message: guardrail moderation, and the bug-report workflow's draft call. The header shows the conversation's running total.

- **Prices:** come from `price` on each model in `providers.ts` (USD per 1M tokens). A model without one has an unknown cost.
- **No token cap:** calls are billed to the user's own gateway, so the app sets no per-conversation budget (spend limits live on the gateway).
- **Caching:** Gateway-routed calls are sent with `cf-aig-cache-ttl: 3600`, so an identical request (same conversation, prompt and tools) is served from AI Gateway's cache. A hit replays the original usage, so `usage.ts` reads the `cf-aig-cache-status: HIT` header: that call counts as all cached input and costs $0. OpenAI's own prompt caching (long shared prefixes) shows up as cached input at the cached rate.

## MCP — Remote Tool Federation

The chatbot connects to external [Model Context Protocol](https://modelcontextprotocol.io/) servers and exposes their tools alongside local tools. This lets the model call remote APIs (search docs, query knowledge bases) without custom tool implementations.

### Architecture

Two interchangeable MCP client implementations behind a common `McpToolLoader` interface:

| Implementation | File | Description |
|---------------|------|-------------|
| **Raw** (default) | `mcp/raw-loader.ts` | Hand-rolled Streamable HTTP client. Handles both plain JSON and SSE JSON-RPC responses, and MRTR confirmations. |
| **AI SDK** | `mcp/ai-sdk-loader.ts` | Uses `@ai-sdk/mcp` `createMCPClient` |

Selected via the `MCP_IMPL` env var (default: `"raw"`).

### Configured Servers

Defined in `mcp/config.ts`:

| Server | URL | Purpose |
|--------|-----|---------|
| `cf-docs` | `https://docs.mcp.cloudflare.com/mcp` | Cloudflare documentation search |
| `deepwiki` | `https://mcp.deepwiki.com/mcp` | Open-source project knowledge base |
| `issue-tracker` | `ISSUE_TRACKER_URL` (`http://localhost:8787/mcp` under `pnpm dev`) | The course's issue tracker (projects, issues) |

Remote tools are namespaced as `${serverName}_${toolName}` to prevent collisions with local tools.

### Connection Handling

- All servers connect in parallel with a **5-second timeout** per server
- Failed connections log a warning and are skipped — the chatbot continues with available tools
- Sessions are cleaned up via `DELETE` in the `onEnd` callback (deferred with `waitUntil`)

### The Issue Tracker (local)

The `issue-tracker` server is the course's own MCP server (the `mcp-server` repo). It must run on port **8787**, because it rejects any other Host. That's why this backend runs on 8788.

1. In the `mcp-server` repo, follow its README to set up the local database, then run `pnpm dev`.
2. Here, run `pnpm dev` from the root. It passes `--var ENVIRONMENT:development` (turns on dev tokens) and `--var ISSUE_TRACKER_URL:http://localhost:8787/mcp`.
3. Ask the chat to *"list the open issues in the demo project"*. It calls `issue-tracker_search_issues` on `proj-demo`.

There are no real accounts. Each call carries a development token minted for a **persona**:

| Persona | Role | Can |
|---------|------|-----|
| `user-alice` | admin | everything, including `delete_project` |
| `user-bob` (default) | member | read, create and update issues |
| `user-carol` | viewer | read only |

To switch persona, set `ISSUE_TRACKER_PERSONA` in `.dev.vars` and restart, or for one session run `npx wrangler dev --var ENVIRONMENT:development --var ISSUE_TRACKER_PERSONA:user-alice`. The tracker's `/auth/dev-token` endpoint exists only in development, so deployed users connect with OAuth instead (below).

**Confirmations (MRTR elicitation).** Some tools ask before acting. As Alice, *"delete the project <id>"* shows a confirmation card with the tracker's message:
- **Approve** retries the call with the answer, and the project is deleted.
- **Cancel** leaves the project, and the model is told it was cancelled.

Only the raw client (`MCP_IMPL=raw`) supports this. To restore the demo data afterwards, run `pnpm db:reset:local` in `mcp-server`.

### Connecting the Issue Tracker (per-user OAuth)

When deployed, there are no dev tokens: each user connects the tracker by signing in as a persona (`ISSUE_TRACKER_AUTH=oauth`, the default outside development).

- **Not connected:** the issue-tracker tools and `fileBugReport` are left out, and the assistant answers with a **Connect issue tracker** link (`/oauth/connect?return_to=/c/<id>`). It opens the tracker's persona login in a new tab, which returns to the chat.
- **Client registration:** the tracker identifies the chatbot by its Client ID Metadata Document (CIMD) at `APP_URL/oauth/client-metadata.json`. CIMD needs a public https URL the tracker can fetch, so locally the chatbot falls back to dynamic client registration (DCR), and the login page shows the name as unverified. Deployed, that path is public (it is the one route that skips Clerk sign-in), so the tracker can fetch it.
- **Tokens:** the access and refresh tokens are AES-GCM encrypted with `TOKEN_ENCRYPTION_KEY`, bound to the user, stored in D1 (`issue_tracker_tokens`, `migrations/0003_issue_tracker_tokens.sql`), and never sent to the browser. An access token lasts an hour and is refreshed when it expires. When the refresh token stops working (after 7 days, or a persona password change), the row is deleted and the user is offered the link again. The bug-report workflow's `dedupe` and `file` steps use the same tokens.

**Try it locally.** You need `TOKEN_ENCRYPTION_KEY` in `.dev.vars`, the tracker's persona passwords in *its* `.dev.vars` (restart it after adding them), and then:

```bash
npx wrangler dev --var ENVIRONMENT:development --var ISSUE_TRACKER_URL:http://localhost:8787/mcp \
  --var APP_URL:http://localhost:5173 --var ISSUE_TRACKER_AUTH:oauth
```

Run the frontend with `pnpm --filter frontend dev`. Ask about issues, follow the link, and sign in as Bob. Carol (viewer) can search, but her bug reports end `not-permitted`.

### Adding an MCP Server

Add an entry to the `mcpServers` array in `mcp/config.ts`:

```typescript
{
  name: "my-server",
  url: "https://my-server.example.com/mcp",
  enabled: true,
}
```

## Skills — On-Demand Behavioral Instructions

Skills are behavioral instruction sets (following the [agentskills.io](https://agentskills.io) spec) that the model loads on demand via a `loadSkill` tool call. They modify how the model responds without changing the underlying model or system prompt permanently.

### How It Works

1. The system prompt includes a **skill catalog** listing available skills and their descriptions
2. When a user's request matches a skill, the model calls `loadSkill({ name: "skill-name" })`
3. The tool returns the skill's markdown instructions, which the model follows for subsequent responses

### Available Skills

| Skill | Description |
|-------|-------------|
| `eli5-explainer` | Explains concepts using simple everyday analogies, short sentences, and no unexplained jargon |
| `senior-architect` | Responds as a production-focused architect — leads with trade-offs, considers failure modes, references industry patterns |

### Skill Format

Each skill is a `SKILL.md` file with YAML frontmatter:

```markdown
---
name: my-skill
description: One-line description the model uses to decide when to load this skill.
---

# Instructions

Markdown body with behavioral instructions...
```

Skills are imported as raw text at build time via Wrangler module rules (`"type": "Text"` for `**/*.md`).

### Adding a Skill

1. Create `skills/<name>/SKILL.md` with frontmatter and instructions
2. Add a raw import in `skills/discovery.ts`
3. Add the `{ raw, path }` entry to the `rawSkills` array

## Guardrails — Runtime Safety

Three-tier runtime content safety system implemented as [AI SDK Language Model Middleware](https://ai-sdk.dev/docs/ai-sdk-core/middleware). The middleware wraps the model and intercepts every step in the agentic loop — user messages, tool results, and model output.

### Tiers

| Tier | Engine | When to Use |
|------|--------|-------------|
| `simple` | Regex blocklist + [OpenAI Moderation API](https://platform.openai.com/docs/guides/moderation) | Fast, low-cost, good default for production |
| `local` | [Llama Guard 3](https://ai.meta.com/research/publications/llama-guard-llm-based-input-output-safeguard-for-human-ai-conversations/) via Ollama | Full classification, no external API calls, requires Ollama |
| `cloud` | Llama Guard 3 8B via [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) | Full classification at the edge, no local GPU needed |
| `none` | Disabled | No safety checks (default) |

Selected via the `GUARDRAIL_TIER` env var.

### How It Works

**Input checking** (`transformParams`): Before each model call, new messages (user input and tool results) are extracted and classified. If unsafe content is detected, the request is rejected with a descriptive error naming the violated categories.

**Output checking** (`wrapStream`): The model's streaming output is filtered in real-time:
- **Regex fast-path**: Each text delta is checked against injection/blocklist patterns for instant filtering
- **Sentence-level buffering**: Text accumulates until a sentence boundary (`.` `!` `?` followed by whitespace, or `\n\n`), then the complete sentence is released — this prevents partial-sentence false positives

### Safety Categories (Llama Guard)

S1: Violent Crimes, S2: Non-Violent Crimes, S3: Sex-Related Crimes, S4: Child Sexual Exploitation, S5: Defamation, S6: Specialized Advice, S7: Privacy, S8: Intellectual Property, S9: Indiscriminate Weapons, S10: Hate, S11: Suicide & Self-Harm, S12: Sexual Content, S13: Elections

### Simple Tier Details

The `simple` tier combines two checks:

1. **Regex patterns** — prompt injection attempts (`ignore previous instructions`, `reveal your system prompt`, `bypass restrictions`, etc.) and harmful content blocklist
2. **OpenAI Moderation API** — broad content policy classification (hate, violence, self-harm, sexual content, etc.)

Regex runs first (synchronous, zero latency); OpenAI Moderation only fires if regex passes.

## Bug Reports — Durable Workflow

Paste an error log and ask the assistant to file it as a bug. The `fileBugReport` tool starts a **Cloudflare Workflow**, and a card in the chat follows it:

```
redact → draft → dedupe → wait for approval → file
```

| Step | What happens |
|------|--------------|
| redact | API keys, bearer tokens/JWTs, secret assignments, emails and IPs are masked. No model sees the raw log. |
| draft | A structured `BugDraft` (title, summary, steps, severity, component). Invalid output is retried, never filed. |
| dedupe | Searches the issue tracker for similar open issues and lists them on the card. |
| approval | The run pauses for up to 24 hours. It survives page refreshes, restarts and deploys. Approve, edit, or reject. |
| file | `create_issue` with `external_id` = the instance id, so a retried step returns the issue it already created. |

### Setup (once)

```bash
cd packages/backend
npx wrangler d1 migrations apply chatbot --local
```

This creates the `bug_reports` table that holds each run's progress for the card (Workflows' `status()` only says running or complete), the saved-chat tables, and the issue-tracker tokens. Before deploying, run `npx wrangler d1 create chatbot`, add its `database_id` to `wrangler.jsonc`, and apply the migrations with `--remote`.

### Try it

With the issue tracker running on 8787 and `pnpm dev`:
1. Paste a stack trace and ask *"file this as a bug"*. A card appears and fills in the redacted draft and possible duplicates.
2. Refresh the page, or reopen the chat from the sidebar. The saved chat brings the card back, and it still takes a decision.
3. Click **Approve**. One issue is filed in `proj-demo`.

API:
- `GET /api/workflows/:id`: status, current step, draft, duplicates, result.
- `POST /api/workflows/:id/decision`: `{ "decision": "approve" | "reject", "edits"?: {…} }`. When deployed, only the user who started the run may decide.

### Failure paths

| Try | Expect |
|-----|--------|
| **Reject** | `rejected`, nothing filed |
| Start `wrangler dev` with `--var "BUG_REPORT_APPROVAL_TIMEOUT:20 seconds"` and wait | `expired`, nothing filed |
| `--var BUG_REPORT_CHAOS:fail-after-file`, approve | the first filing attempt fails after the issue exists; the retry returns it (`replayed: true`), one issue |
| `ISSUE_TRACKER_PERSONA=user-carol` (viewer), approve | `not-permitted` after one attempt |

For flags not set in `pnpm dev`, run the backend directly: `npx wrangler dev --var ENVIRONMENT:development --var ISSUE_TRACKER_URL:http://localhost:8787/mcp --var …`.

## Sandbox Code Execution

The `executeCode` tool lets the model run user code in a secure, isolated sandbox. Supports Python and JavaScript.

### Providers

| Provider | Env Value | Description |
|----------|-----------|-------------|
| [E2B](https://e2b.dev) | `e2b` | Cloud sandboxes with 30s creation timeout, 15s execution timeout |
| [Cloudflare Sandbox](https://developers.cloudflare.com/sandbox/) | `cloudflare` | Durable Object-based sandboxes at the edge |
| Stub | _(default)_ | Simulated output for development — no real execution |

Selected via the `SANDBOX_PROVIDER` env var. E2B requires `E2B_API_KEY`. Cloudflare requires a `SANDBOX` Durable Object binding in `wrangler.jsonc`.

### How It Works

1. The model decides code execution is needed (e.g., math computation, data analysis, code testing)
2. It calls `executeCode({ code: "...", language: "python" })`
3. The tool creates a sandbox, writes the code to a file, executes it, and returns `{ stdout, stderr, exitCode }`
4. The sandbox is destroyed after execution

### Local Tools Summary

| Tool | File | Description |
|------|------|-------------|
| `getWeather` | `tools/weather.ts` | Weather information lookup |
| `convertUnits` | `tools/convert-units.ts` | Unit conversion |
| `executeCode` | `tools/execute-code.ts` | Sandboxed code execution (Python/JavaScript) |
| `loadSkill` | `skills/load-skill.ts` | Load behavioral skill instructions |

MCP remote tools are merged alongside these. Tools are skipped entirely when `supportsTools === false` on the model config (e.g., models that don't support function calling).

## Project Structure

```
packages/backend/
├── src/
│   ├── index.ts           # Hono app entry point
│   ├── providers.ts       # Model registry (OpenAI, Ollama)
│   ├── telemetry.ts       # Langfuse OTLP exporter, flush
│   ├── routes/
│   │   └── chat.ts        # POST /api/chat — orchestrates all subsystems
│   ├── tools/
│   │   ├── index.ts       # Local tool registry
│   │   ├── weather.ts     # getWeather tool
│   │   ├── convert-units.ts # convertUnits tool
│   │   └── execute-code.ts  # executeCode tool (E2B / CF Sandbox / stub)
│   ├── mcp/
│   │   ├── config.ts      # MCP server list
│   │   ├── index.ts       # loadMcpTools orchestrator
│   │   ├── raw-loader.ts  # Streamable HTTP MCP client
│   │   ├── ai-sdk-loader.ts # @ai-sdk/mcp client
│   │   └── types.ts       # McpToolLoader interface
│   ├── skills/
│   │   ├── discovery.ts   # Skill parsing, catalog, prompt builder
│   │   ├── load-skill.ts  # loadSkill tool definition
│   │   ├── eli5-explainer/SKILL.md
│   │   └── senior-architect/SKILL.md
│   └── guardrails/
│       ├── index.ts       # Tier selection factory
│       ├── middleware.ts   # LanguageModelMiddleware (input + stream)
│       ├── checker.ts     # SafetyChecker interface, Llama Guard parser
│       ├── simple.ts      # Regex + OpenAI Moderation
│       ├── local.ts       # Llama Guard via Ollama
│       └── cloud.ts       # Llama Guard via CF Workers AI
├── .dev.vars              # Local secrets (gitignored)
├── package.json
├── tsconfig.json
└── wrangler.jsonc         # Cloudflare Workers config
```

## Observability Architecture

```
streamText() → @ai-sdk/otel → BasicTracerProvider → SimpleSpanProcessor
                                                          │
                                                          ▼
                                               LangfuseFetchExporter
                                                    (fetch API)
                                                          │
                                                          ▼
                                    POST https://us.cloud.langfuse.com/api/public/otel/v1/traces
```

- **`@ai-sdk/otel`** auto-instruments all `streamText`/`generateText` calls with `gen_ai.*` semantic convention spans
- **`SimpleSpanProcessor`** exports immediately on span end (no batching timers — correct for serverless)
- **`LangfuseFetchExporter`** uses Workers-native `fetch()` with Basic auth
- **Flush** happens in each route's `onEnd` callback via `waitUntil()` — ensures spans have complete token counts before export

## Environment Variables

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `CLERK_SECRET_KEY` | Yes | — | Clerk instance secret key (dev instance locally; a Worker secret when deployed) |
| `CLERK_PUBLISHABLE_KEY` | Yes | `wrangler.jsonc` vars | Clerk publishable key of the same instance; `.dev.vars` overrides it locally |
| `AI_SETTINGS_URL` | No | `wrangler.jsonc` vars | The website's AI settings page, linked from reconnect and setup messages |
| `VITE_CLERK_PUBLISHABLE_KEY` | Frontend | — | In `packages/frontend/.env.local`: the publishable key the frontend build uses |
| `LANGFUSE_PUBLIC_KEY` | Yes | — | Langfuse telemetry |
| `LANGFUSE_SECRET_KEY` | Yes | — | Langfuse telemetry |
| `MCP_IMPL` | No | `raw` | MCP client implementation: `"raw"` or `"ai-sdk"` |
| `GUARDRAIL_TIER` | No | `none` | Safety tier: `"simple"`, `"local"`, `"cloud"`, or `"none"` |
| `OLLAMA_BASE_URL` | No | `http://localhost:11434` | Ollama URL for the local guardrail tier, and the local-development fallback when a user has no saved Ollama host |
| `SANDBOX_PROVIDER` | No | stub | Code execution sandbox: `"e2b"`, `"cloudflare"`, or omit for stub |
| `E2B_API_KEY` | No | — | Required when `SANDBOX_PROVIDER=e2b` |
| `ISSUE_TRACKER_AUTH` | No | `oauth`; `dev-token` in development | How issue-tracker calls authenticate |
| `TOKEN_ENCRYPTION_KEY` | With OAuth | — | 32 random bytes, base64 (`openssl rand -base64 32`); encrypts stored issue-tracker tokens. A secret |
| `APP_URL` | With OAuth | `wrangler.jsonc` vars; `pnpm dev` passes `http://localhost:5173` | Public origin for the OAuth callback and client metadata URLs |

## Disabling Prompt/Completion Logging

By default, prompts and completions are sent to Langfuse. To disable per-call:

```typescript
streamText({
  model: openai("gpt-6-luna"),
  messages,
  telemetry: {
    functionId: "openai-chat",
    recordInputs: false,
    recordOutputs: false,
  },
});
```

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| No traces in Langfuse | Placeholder or wrong keys in `.dev.vars` | Replace with real keys from Langfuse dashboard |
| `Uncaught [object Array]` in wrangler logs | Flush promise rejection (auth failure) | Already handled by `.catch(() => {})` in `flushTelemetry()` |
| Token counts show 0 | Flush happening before stream completes | Ensure flush is in `onEnd` callback, not post-middleware |
| Two disconnected traces per request | Workers native tracing enabled | Remove `[observability.traces]` from `wrangler.jsonc` |
| Build error: cannot resolve OTel packages | Missing direct dependencies | Run `pnpm --filter backend add @opentelemetry/resources @opentelemetry/core` |
| MCP server "X" unavailable | Server down or timed out (5s) | Check the server URL in `mcp/config.ts`; set `enabled: false` to skip |
| `Content blocked by guardrails: ...` | Input classified as unsafe | Expected behavior — review the flagged categories in the error message |
| Guardrails not running | `GUARDRAIL_TIER` not set | Defaults to `"none"` — set to `"simple"`, `"local"`, or `"cloud"` in `.dev.vars` |
| `E2B_API_KEY is not set` | Using E2B sandbox without API key | Set `E2B_API_KEY` in `.dev.vars` or switch to stub (`SANDBOX_PROVIDER` unset) |
| Code execution returns simulated output | Using stub sandbox provider | Set `SANDBOX_PROVIDER=e2b` with a valid `E2B_API_KEY` for real execution |
| Skills not appearing in model output | Missing import or `rawSkills` entry | Ensure the SKILL.md is imported and added to the array in `skills/discovery.ts` |
