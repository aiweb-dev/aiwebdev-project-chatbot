# Tasks

## 1. Spikes and dependencies

- [x] 1.1 Spike (design D3): call `openai/gpt-6-luna`, an `anthropic/…` model and `@cf/google/gemma-4-26b-a4b-it` through a test gateway twice, once with hand-built provider-endpoint clients and once with `createAI` (`agents/models/ai-sdk`), each using a Run-only gateway token with stored keys. Record in design.md D3 which works, and whether native reasoning and thinking options and `cf-aig-cache-status` survive. Done when D3 names the chosen transport.
- [x] 1.2 Add the backend dependencies (`@clerk/backend`, `@ai-sdk/anthropic`, `@ai-sdk/openai-compatible`, plus `agents` only if 1.1 chose `createAI`) and the frontend dependency `@clerk/react`. Verify with `pnpm install` and `pnpm build`.
- [x] 1.3 Check the installed AI SDK provider versions for the exact effort and thinking option names (OpenAI `reasoningEffort`, Anthropic thinking budget, Ollama `think` levels), and fill in the mapping table in design.md D4.

## 2. Clerk authentication (backend)

- [x] 2.1 Replace `auth/access.ts` with Clerk middleware on `/api/*` and `/oauth/*`, exempting `/oauth/client-metadata.json`. Use `authenticateRequest` with `acceptsToken: ["session_token", "api_key"]` and `authorizedParties: [APP_URL]`, and set `userId` on the context. Verify with unit tests for no credentials (401 `auth_required`), a valid session, a valid API key, a revoked API key, a token for another authorized party, and public client metadata.
- [x] 2.2 Switch the owner to the Clerk `userId` in `chats/store.ts`, `routes/chats.ts`, `routes/workflows.ts`, `routes/oauth.ts` and the OAuth token store, and remove the `local` owner fallback. Verify with tests that a second user gets 404 for the first user's chat and 403 for its workflow decision, locally as well as deployed.
- [x] 2.3 Add migration `0004_clerk_owners.sql`, which clears `messages`, `chats`, `bug_reports` and `issue_tracker_tokens` and drops `chats.token_total`. Remove the token-cap check and `CHAT_TOKEN_CAP`. Verify that `npx wrangler d1 migrations apply chatbot --local` succeeds and the token-cap tests are deleted or replaced.
- [x] 2.4 Set Langfuse `langfuse.user.id` from the Clerk `userId`. Verify with a telemetry test that a request's spans carry it.
- [x] 2.5 Update `wrangler.jsonc` vars (add `CLERK_PUBLISHABLE_KEY` and `AI_SETTINGS_URL`; remove `ACCESS_*`, `AI_GATEWAY_*` and `CHAT_TOKEN_CAP`), `types.ts` and `.dev.vars.example` (add the `CLERK_*` keys; remove `OPENAI_API_KEY` and `AI_GATEWAY_TOKEN`). Verify that `pnpm build` and `wrangler types` pass with no stale bindings referenced.

## 3. Clerk sign-in (frontend)

- [x] 3.1 Add `ClerkProvider` in `main.tsx` (`VITE_CLERK_PUBLISHABLE_KEY`), a `/sign-in` route with `<SignIn />`, a root-layout gate that redirects signed-out users with `redirect_url`, and `<UserButton />` in the header. Add `packages/frontend/.env.example`. Verify by hand: signed out, `/c/<id>` leads to sign-in and back to `/c/<id>`; sign out leads to sign-in.
- [x] 3.2 Send the user to sign-in, keeping the current URL, whenever `/api/*` returns 401: the chat transport, the chats loader, the history sidebar and the workflow card polling. Verify by expiring the session in dev, sending a message, and landing on sign-in.
- [x] 3.3 Check that the built frontend contains no secret key (`grep -r sk_ packages/frontend/dist` finds nothing) and that same-origin `/api` calls carry the session cookie through the Vite proxy.

## 4. User AI settings and model catalog

- [x] 4.1 Implement `resolveAISettings(env, userId)` (design D2): Clerk `getUser`, Zod validation copied from the website's rules, a 60-second per-isolate cache, and eviction after a gateway auth failure. Verify with unit tests for a valid connection, missing metadata, a malformed token (counts as not configured), a cache hit, expiry and eviction.
- [x] 4.2 Implement `gatewayModel(gateway, modelId)` using the transport chosen in 1.1, by prefix (`openai/`, `anthropic/`, `@cf/`, other), sending `cf-aig-authorization` with no vendor key headers. Verify with unit tests that inspect each outgoing request's URL and headers (no `Authorization` to OpenAI, no `x-api-key` to Anthropic, gateway token present).
- [x] 4.3 Replace the `models` registry with the catalog and `resolveModel()` (design D4), including effort `options()` per provider and the uncatalogued saved-model fallback. The launch entries are `openai/gpt-6-luna`, `@cf/google/gemma-4-26b-a4b-it` and the Anthropic models, with prices from vendor pages or none. Verify by updating `providers.test.ts`: effort → provider options for each provider, the defaults, an unsupported effort rejected, and the uncatalogued model resolved with tools on and no efforts.
- [x] 4.4 Implement the default-model rule (the user's Ollama model when Ollama is active and available, otherwise the saved gateway model, otherwise the Workers AI Gemma model). Verify with a unit test for each branch.
- [x] 4.5 Map gateway errors (401/403 → reconnect message with `AI_SETTINGS_URL`; not found; anything else → the provider's message) through one function that never echoes request headers. Verify with unit tests, including one asserting the token string is absent from every mapped error.

## 5. Ollama discovery

- [x] 5.1 Implement discovery (design D5): host from settings with the dev-only `OLLAMA_BASE_URL` fallback, http/https only, `/api/tags` plus parallel `/api/show` under one 3-second signal, a 60-second cache per host, and capabilities mapped to `supportsTools`, `efforts` and `details`. Verify with unit tests on fixture responses: a tools model, a model without tools, a thinking model (with and without named levels, both offering `off` and `high`), a failing `/api/show`, a timeout, and a non-http host.
- [x] 5.2 Resolve `ollama/<name>` ids through discovery, with `ollama-ai-provider-v2` at `{host}/api` and `think` set from the effort. Verify by chatting locally with `ollama/gemma4:12b` at effort `off` (no reasoning parts) and `high` (reasoning parts).
- [ ] 5.3 Write `docs/ollama-tunnel.md` (design D11): quick tunnel with the host-header rewrite, `OLLAMA_ORIGINS`, saving the host in the website settings, checking it, stopping it, the security warning, and the optional named tunnel. Link it from the README and AGENTS.md. Verify by following the guide against the deployed chatbot (task 9.3).

## 6. API: models endpoint and chat route

- [x] 6.1 Add `GET /api/models` (design D6), built on the same resolution code as the chat route. Verify with route tests: a connected user with Ollama, an Ollama-only user (no gateway models), and nothing configured (an empty list, `gatewayConnected: false`, `setupUrl`). Assert the token is absent from the response body.
- [x] 6.2 Update `POST /api/chat`: accept `effort`, resolve the model from the user's available models, return 400 for unknown models and unsupported efforts, and 409 `no_models` when nothing is available. Use the resolved model for the answer, follow-ups and title, and keep the gateway cache header for gateway models. Verify with route tests for each error case and for a gateway model with effort.
- [x] 6.3 Set the trace function ID from the provider (`openai-chat`, `anthropic-chat`, `workers-ai-chat`, `ollama-chat`, `gateway-chat`) and record the model id and effort as span attributes. Verify with the telemetry test from 2.4.
- [x] 6.4 Move the guardrails `simple` tier's moderation call to the user's gateway `/openai/moderations`, skipping it (with a log line) when there's no gateway. Verify with guardrail tests for moderation going to the gateway URL, skipped when there's no gateway, and fail-open on an HTTP error.
- [x] 6.5 Add a test that sends a chat through a mocked gateway and asserts the gateway token is absent from the stream, the saved message JSON and the exported span attributes.

## 7. Bug-report workflow

- [x] 7.1 Pass `{ owner, model, effort }` in the workflow params, never credentials. In the draft step, call `resolveAISettings(owner)` and `resolveModel`, and fail with a clear "gateway not connected" error when the model can't be resolved. Verify with workflow tests: the draft uses the chosen model, the params contain no token, and a missing gateway fails the step.
- [x] 7.2 Make decisions starter-only in every environment, removing the local "anyone may decide" path. Verify with a route test where a second user is refused locally.

## 8. Frontend: picker and effort

- [x] 8.1 Fetch `/api/models` once per page load. Render the `ModelSelector` in `PromptInputFooter`, grouped by provider and then "Local (Ollama)", with a hover card for Ollama details, and select `defaultModel` initially. Remove the hard-coded `models` array and the `import.meta.env.DEV` gate. Verify by hand in dev with Ollama running and stopped.
- [x] 8.2 Add the effort `PromptInputSelect`: the levels from the selected model, its default on model change, hidden when the model has none. Keep model and effort in refs read by the transport's `body()`. Verify in the network panel that messages and the resend after confirmation carry `effort`, and that a model without effort control sends none.
- [x] 8.3 Replace the empty state with a setup message linking to `setupUrl`, and disable submit, when the model list is empty. Show the 409 `no_models` error the same way. Verify by hand with a dev-instance user that has no metadata.

## 9. Evals, CI, docs and rollout checks

- [ ] 9.1 Eval provider: send `Authorization: Bearer $CLERK_EVAL_API_KEY` on chat, status and decision calls, and fail fast when it's unset. Update `.github/workflows/evals.yml`: add the dev-instance Clerk keys to `.dev.vars`, drop `AI_GATEWAY_TOKEN` and the app's `OPENAI_API_KEY` line from `.dev.vars` (keep the grader's), and add the `CLERK_EVAL_API_KEY` secret. Verify by running `pnpm eval:tools` locally with the CI user's key, then running the Evals workflow manually once.
- [x] 9.2 Update AGENTS.md (auth, providers, models endpoint, env table, the token cap removed, the Ollama tunnel link) and the README setup steps. Verify that every variable in `.dev.vars.example` and the frontend `.env.example` appears in the env table, and that no removed variable remains.
- [x] 9.3 Rollout per the design's Migration Plan: Clerk origins and redirects, secrets, remote migration `0004`, deploy behind Access, smoke test (sign-in carried over from ai-web.dev, `/api/models`, a chat on each launch model, a bug report, an Ollama tunnel per the docs), delete the Access app, then remove the old secrets. Verify that a signed-out visitor gets the Clerk sign-in page, `/oauth/client-metadata.json` is public, and `wrangler secret list` shows no `OPENAI_API_KEY` or `AI_GATEWAY_TOKEN`.

## Workflow follow-up

- Run `openspec validate user-gateway-models --strict` before implementation and again before archive.
- Archive the change once it has shipped, and update the `project_access_auth` memory to say the switch is live.

## 10. Course checkpoints (`course` branch, tags `lesson-07` to `lesson-20`)

Decided with the user: rebuild lessons 07 to 20 in place (none are locked), sign-in and the user's gateway first appear at lesson 07, learners use their own Clerk app with the `.dev.vars` gateway fallback (task 4.1 follow-up), and `0004` is folded into `0002`. `lesson-20` must equal `main` outside `openspec/`, `AGENTS.md` and `.github/workflows/lesson-tags.yml` (course-checkpoint-history design §2).

**Where each piece lands**
- 07: Clerk sign-in and middleware, `resolveAISettings` with the dev fallback, gateway transport, catalog and effort options, `GET /api/models`, the model and effort pickers, the setup state, `.env.example`, `CLERK_*` and `AI_*` in `.dev.vars.example`, `AI_SETTINGS_URL`.
- 08: Ollama discovery and the Local (Ollama) group; reasoning trace.
- 10: follow-ups and titles use the resolved model.
- 13: MCP credentials carry the Clerk `userId`.
- 16: workflow draft resolves the starter's gateway (`draft-model.ts`); decisions are starter-only.
- 17: moderation goes through the user's gateway.
- 18: evals sign in with `CLERK_EVAL_API_KEY`.
- 19: saved chats and OAuth tokens owned by the Clerk user, `fallbackTitle`, the production Clerk key (`.env.production`, `pk_live` var), `docs/ollama-tunnel.md`.
- 20: usage and cost metadata, the cost meter, gateway caching. No token cap and no `token_total`.

**Method (per step, from 20 down):** in a worktree, `git revert --no-commit` the lesson's original commit onto the new tree, resolve conflicts keeping the new architecture, hand-strip what the lesson and later lessons add, then verify with the `lesson-tags.yml` steps (frozen install, typecheck, build, backend tests, no tracked `.dev.vars`) and grep for later-lesson code. Replay the trees with `git commit-tree` onto the parent of the current `lesson-07` commit. Derive each lockfile with `pnpm install --lockfile-only`.

- [x] 10.1 Back up `course` and every tag (`backup/course-before-user-gateway`, `backup/lesson-*`; never `git push --tags` while these exist) and build the new lesson-20 tree from `main` (`new/T20`)
- [x] 10.2 Strip lesson 20 to get the lesson-19 tree (`new/T19`); verified: typecheck, build and 161 backend tests pass
- [x] 10.3 Strip 19 down to 07 (`new/T18` … `new/T07`); each tree passes frozen install, typecheck, build and backend tests. Lesson 07 has no Ollama and no reasoning trace (they stay in 08); effort options are in 07
- [x] 10.4 Replay the trees as new commits on `lesson-05` (refs `refs/replay/lesson-07` … `lesson-20`, same authors, dates and messages), run the tag checks on every one, and check `git diff --stat lesson-20 main -- . ':!openspec' ':!AGENTS.md' ':!.github/workflows/lesson-tags.yml'` prints nothing
- [x] 10.5a Force-pushed `course` and `lesson-07` to `lesson-20` by name (user confirmed 2026-12-09). Lessons 19 and 20 were re-titled: "saved chats, per-user OAuth" (no Access identity) and "gateway caching" (no token cap)
- [x] 10.5b Push `main`, then run the Lesson tags workflow manually (it lives on `main` only, so the tag pushes did not trigger it). Done 2026-12-13 with connect-in-chat 7.6: Lesson tags run 49154263123 passed for every tag

