# Chatbot API Backend

Hono + Cloudflare Workers backend with AI SDK v7. The sections below cover what this checkpoint of the course chatbot includes.

## Prerequisites

- [Node.js](https://nodejs.org/) v22+ (see `.nvmrc`)
- [pnpm](https://pnpm.io/)
- A [Cloudflare account](https://dash.cloudflare.com/sign-up)
- An [OpenAI API key](https://platform.openai.com/api-keys)
- A [Langfuse account](https://cloud.langfuse.com) (US region)
- (Optional) [Ollama](https://ollama.com) on `:11434` — your local models appear in the model picker when running locally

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

## API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `POST /api/chat` | POST | Accepts `{ id?, messages, model?, effort? }`, streams back via AI SDK UIMessageStream. 400 for an unknown model or unsupported effort, 409 `no_models` when the user has nothing to chat with |
| `GET /api/models` | GET | The signed-in user's available models (id, name, provider, tools, effort levels, details), the default model, whether a gateway is connected and the AI settings URL. Never the token |

Models come from the signed-in user's own setup (`providers.ts`, `ai/`):

- **Gateway models** use the gateway saved in the user's Clerk account. Ids follow the gateway's naming: `openai/gpt-6-luna`, `anthropic/claude-sonnet-5-5`, `@cf/google/gemma-4-26b-a4b-it`. Known vendors are called through their native gateway endpoints (so reasoning effort and thinking apply); other `provider/model` ids use the provider-neutral route. The catalog (`catalog` in `providers.ts`) lists display name, tool support, effort levels; to add a hosted model, add an entry. The user's saved model is always offered, even uncatalogued.
- **Ollama models** (`ollama/<name>`) are discovered from the user's Ollama host (`ai/ollama.ts`; locally it falls back to `OLLAMA_BASE_URL`). Thinking models offer `off` and `high`.
- **Default model** when a request names none: the user's Ollama model if Ollama is their active backend and available, else their saved gateway model, else `@cf/google/gemma-4-26b-a4b-it`.
- **Effort** (`off`, `low`, `medium`, `high`) maps to each provider's own setting: OpenAI `reasoningEffort`, Anthropic adaptive thinking plus `effort`, Ollama `think`.

## Local Tools

| Tool | File | Description |
|------|------|-------------|
| `getWeather` | `tools/weather.ts` | Weather information lookup |
| `convertUnits` | `tools/convert-units.ts` | Unit conversion |

Tools are skipped entirely when `supportsTools === false` on the model config (e.g., models that don't support function calling).

## Project Structure

```
packages/backend/
├── src/
│   ├── index.ts           # Hono app entry point
│   ├── providers.ts       # Model registry (OpenAI, Ollama)
│   ├── telemetry.ts       # Langfuse OTLP exporter, flush
│   ├── routes/
│   │   └── chat.ts        # POST /api/chat — orchestrates all subsystems
│   └── tools/
│       ├── index.ts       # Local tool registry
│       ├── weather.ts     # getWeather tool
│       └── convert-units.ts # convertUnits tool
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
| `OLLAMA_BASE_URL` | No | `http://localhost:11434` | Local-development fallback Ollama URL, for when a user has no saved Ollama host |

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
