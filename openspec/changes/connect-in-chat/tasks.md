# Tasks

## 1. Spike and tracker dependency

- [x] 1.1 Spike (design D1): in a scratch test with AI SDK 7.1.1, register a `needsApproval` tool, approve its call, then resend with that tool registered but left out of `activeTools`. Record in design.md D1 whether `execute` runs. Done when D1 names the confirmed approach (`activeTools` gating, or always-active with a "use only when not connected" description).
- [x] 1.2 In `mcp-server`, implement the companion change `add-whoami-tool` (tool returns `{ id, name, role }` for the caller), deploy the hosted tracker and push `main`. Done: commit `ceca19c`, deployed to staging and production, and a persona login there gets `whoami` as Bob/member (staging) and Carol/viewer (production) with no token echoed. Tagging moved to 7.1.

## 2. Connection status (backend)

- [x] 2.1 Add a `whoami` helper over the raw loader with a 60 s per-owner cache and an `invalidate(owner)` (design D3). A missing tool returns no identity, and a load failure throws. Verify with unit tests for identity, missing tool, failure and cache invalidation.
- [x] 2.2 Add `routes/connections.ts` with `GET /api/connections` (status per configured server, `canManage` false in dev-token mode), mounted under the `/api` auth guard. Verify with route tests for each spec scenario (unconnected, connected with identity, no identity, unavailable, development persona), including that no token appears in any response body.
- [x] 2.3 Invalidate the identity cache in `/oauth/callback` and `/oauth/disconnect`. Verify with `routes/oauth.test.ts`: after disconnect, `GET /api/connections` shows not connected.

## 3. Popup login (backend)

- [x] 3.1 `/oauth/connect` accepts `mode=popup` and stores it in `PendingLogin`. In popup mode, `/oauth/callback` and all its `problem` paths return the result page (design D2: `BroadcastChannel("connections")` post with `connected | denied | error`, `window.close()`, close-yourself fallback text, `no-store`, a CSP with a script hash). Verify with `routes/oauth.test.ts` covering success, denied, expired state and wrong owner in both modes, and that redirect mode is unchanged.

- [x] 3.2 Follow Clerk's handshake in `requireUser` for page navigations (design D6), and send `X-Forwarded-Host`/`-Proto` from the Vite `/oauth` proxy (`xfwd`). Verify with `auth/clerk.test.ts` (a handshake redirects with Clerk's headers, cookies pass on when signed in, fetches still answer 401) and in the browser: the callback no longer answers `auth_required`.

## 4. In-chat connect request (backend)

- [x] 4.1 Add the `connectIssueTracker` tool (no input, `needsApproval: true`; `execute` re-checks `isConnected` and returns `{ connected, persona? }`). Register it in the chat route in OAuth mode, gated as decided in 1.1. Remove `connectUrl`. Verify with `routes/chat.test.ts`: an unconnected user's tools include it, a connected user's active tools don't, and an approved call's resend returns `connected: true` along with the tracker tools.
- [x] 4.2 Update `prompts/system.ts` (design D5) and bump `SYSTEM_PROMPT_VERSION`. Verify the prompt test shows no `/oauth/connect` URL and does mention `connectIssueTracker`.
- [x] 4.3 Add an eval case: an unconnected user asking for their issues makes a `connectIssueTracker` call and gets no `/oauth/connect` link. It lives in its own suite (`datasets/connect.yaml`, `promptfooconfig.connect.yaml`, `pnpm eval:connect`), not `tools.yaml`: CI runs dev tokens, where the tracker is always connected. Verify by running `pnpm eval:connect` with the backend on `ISSUE_TRACKER_AUTH=oauth`, `CLERK_EVAL_API_KEY` set, and no stored token for the eval user.

- [x] 4.4 Fix the resend after an answered card (design D7): a 400 with a clear message, plus a Continue action, when the selected model can't run the answered call; follow-ups built from `result.responseMessages`; the decline reason and prompt rule stop the model pointing at a Connect button. Verify with `routes/chat.test.ts` (the 400) and `routes/chat.connect.test.ts` (follow-ups see the connect result, which fails on the old code; the decline rule is in the prompt), and in the browser: with a model without tools picked, an answered card shows the message and Continue, and Continue on a tools model finishes the answer, and the follow-up call runs without `MissingToolResultsError`. Done: checked with Not now, tev1:4b and then Gemma 4 26B. The answer pointed to the Connections menu. No chips appeared, because Gemma names the key `follow_up_prompts`, which fails the schema in every chat, approval or not. That is a separate issue.

## 5. Frontend

- [x] 5.1 Add `lib/connections.ts` (design D4: shared store, `BroadcastChannel` listener, refetch on focus, `connect()` with popup, a same-tab fallback when blocked and `popup.closed` polling, plus `disconnect()` and `switchUser()`). Verify with unit tests using a mocked `window.open` and `BroadcastChannel`: connected, denied, closed without a message, blocked popup.
- [x] 5.2 Add `components/ai-elements/connect-card.tsx`, modelled on `Confirmation` (states: pending, connecting, connected as name/role, declined, final on reopen). Render it for `connectIssueTracker` approval parts in `routes/c.$chatId.tsx`, and auto-approve when the store reports connected. Verify in the browser: unconnected, ask "list my issues", Connect, log in as Bob, and the card shows "Connected as Bob (member)" and the issues are listed without retyping.
- [x] 5.3 Add `components/connections-menu.tsx` in the header next to `UserButton` (status per server, persona and role, Connect, Switch user, Disconnect, read-only in dev-token mode). Verify in the browser for each chat-ui Connections menu scenario, including switching from Bob to Carol.
- [x] 5.4 Remove the now-unused app-link `onLinkCheck` comment that names the connect link in `message.tsx` (keep the behaviour for other in-app links). Verify `pnpm build` passes.

## 6. Docs and integration

- [x] 6.1 Update the "Per-user OAuth" section of AGENTS.md (connect card, popup and result page, `/api/connections`, the Connections menu, `whoami` dependency). Verify the section no longer mentions the model writing a connect link.
- [ ] 6.2 End-to-end check in two tabs against the deployed app: connect from the menu in tab A while tab B has a pending card. Tab B's card completes and continues, and both menus show the persona. Then Disconnect in tab B, and tab A's menu shows not connected. Deferred (user, 2026-12-12) until the production deploy.
- [x] 6.3 Run `openspec validate connect-in-chat --strict` and the backend and frontend test suites. All pass.

## 7. Course checkpoints (tracker tags, `course` branch, `lesson-13` to `lesson-20`)

Decided with the user (2026-12-12): split the change across lessons 13 and 19, because the connect card needs per-user OAuth, which arrives in lesson 19. The change isn't archived until lessons 13 to 20 include it. `lesson-20` must equal `main` outside `openspec/`, `AGENTS.md` and `.github/workflows/lesson-tags.yml`. Use the method of `user-gateway-models` task 10 (strip from 20 down, replay with `git commit-tree`, lockfiles from `pnpm install --lockfile-only`). Never `git push --tags`, because `backup/lesson-*` tags exist; push tags by name. This rebuild replaces the tags that `user-gateway-models` 10.5b has yet to check, so the Lesson tags workflow runs once, after 7.6.

**Where each piece lands**
- 13 (MCP): `mcp/identity.ts` (`whoami`, cached per owner), `McpToolNotFoundError`, `callMcpTool` and the `withCredentials` export (both from lesson 16, which `whoami` needs; lesson 16 no longer adds them), server `title`s, and `GET /api/connections` for dev tokens only (`public`, `connected` with the development persona, `unavailable`; `canManage` always false; no `oauth/tokens` import). A read-only Connections menu in the header. The two D7 fixes that also apply to MCP confirmations: the 400 with Continue for a model without tools, and follow-ups from `result.responseMessages`.
- 14 to 18: carry the lesson-13 pieces forward unchanged.
- 19 (Infra & security): the `connectIssueTracker` tool and the chat route's gating, the prompt rule (`team-assistant@6`) with D7's decline wording, popup mode and the result page in `/oauth`, identity invalidation on callback and disconnect, Clerk's handshake (D6) and `xfwd`, the connect card, the store's `connect`/`disconnect`/`switchUser` and `BroadcastChannel`, the menu's actions and `canManage`, the connect eval suite, frontend vitest and `connections.test.ts`, and the `message.tsx` link change.
- 20: unchanged apart from carrying the above.
- Tracker: `whoami` at both of its lesson tags (`lesson-13`, and `lesson-16`, which learners and CI use from lesson 16 on), so `ISSUE_TRACKER_REF` stays `lesson-16`.

- [x] 7.1 Commit this change to the chatbot's `main` (with the user's go-ahead on where). Done: one commit on `main` (user, 2026-12-13).
- [x] 7.2 Tracker: back up `lesson-13` and `lesson-16` (`backup/lesson-13-before-whoami`, `backup/lesson-16-before-whoami`). Make one commit per tag: the tag plus `ceca19c`'s code (`src/`, `test/`, `README.md`; not its `openspec/` change). Same author and message as `ceca19c`. Verify the tracker's typecheck and tests pass on both. Run `pnpm dev` at the new `lesson-13` and check that `whoami` answers as the dev persona. Done (local tags only): `lesson-13` → `12ea232` (41 tests), `lesson-16` → `4fb0b24` (50 tests), both `ceca19c`'s own diff; `whoami` at lesson 13 answers Bob/member.
- [x] 7.3 Chatbot: back up `course` and `lesson-13` to `lesson-20` under names that don't collide with the existing `backup/lesson-*` tags (e.g. `backup/connect-in-chat/lesson-13`). Build the new lesson-20 tree from `main`. Done: `backup/connect-in-chat/course` (branch) and `backup/connect-in-chat/lesson-13`…`20` (tags); the tree is `refs/cic/T20`.
- [x] 7.4 Build the new lesson-19 tree, then 18 down to 13, each the current tag's tree plus its pieces above. Verify every tree with the `lesson-tags.yml` steps (frozen install, typecheck, build, backend tests, no tracked `.dev.vars`). In 13 to 18, grep for `/oauth`, `isConnected`, `connectIssueTracker`, `BroadcastChannel` and `canManage: true`, and expect none. In the browser at lesson 13 (dev tokens), check that the menu shows "Development persona as Bob (member)" with no actions. Done: `refs/cic/T13`…`T19` pass every check (backend tests 102 at 13–15, 133 at 16, 140 at 17–18, 196 + 9 frontend at 19), the grep finds nothing in 13–18, and the lesson-13 menu showed "Development persona as Bob (member)" with no actions.
- [x] 7.5 Replay 13 to 20 as new commits on `lesson-12` (same authors, dates and messages; lesson 13's message mentions the Connections menu, lesson 19's the connect card). Verify that `git diff --stat lesson-20 main -- . ':!openspec' ':!AGENTS.md' ':!.github/workflows/lesson-tags.yml'` prints nothing, and that every tree passes the 7.4 checks. Done: `refs/replay/lesson-13`…`20` (local), each tree identical to its checked `T`; the diff prints nothing.
- [x] 7.6 With the user's confirmation, push by name: tracker tags `lesson-13` and `lesson-16`; chatbot `main`, `course` and `lesson-13` to `lesson-20`. Then run the chatbot's Lesson tags workflow manually (it also completes `user-gateway-models` 10.5b). Verify it passes for every tag. Done 2026-12-13 (user confirmed): pushed, and Lesson tags run 49154263123 passed for all 17 tags.

## Workflow follow-up

- Archive `connect-in-chat` after it ships, and archive `add-whoami-tool` in `mcp-server` alongside it.
