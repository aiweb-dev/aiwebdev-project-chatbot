# Design

## Context

See proposal.md (Why). The current pieces this builds on:

- **OAuth routes** (`routes/oauth.ts`): `/oauth/connect` seals a `PendingLogin` (state, PKCE verifier, client id, issuer, owner, `returnTo`) in an encrypted HttpOnly cookie scoped to `/oauth` and redirects to the tracker. `/oauth/callback` checks it, stores tokens, then 302s to `returnTo`. `/oauth/disconnect` exists but has no caller.
- **Chat route** (`routes/chat.ts`): computes `connectUrl` when `ISSUE_TRACKER_AUTH=oauth` and `isConnected` is false. The system prompt (`prompts/system.ts`) then tells the model to write that link. Tools are rebuilt on every request.
- **Pause and resume already exists for MRTR**: a tool with `needsApproval`, a card rendered from the approval part, `addToolApprovalResponse`, and `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses` resending.
- **Links in answers**: Streamdown's link safety opens app paths with `window.open(url, "_blank")`. This is the new-tab split.
- **Tracker tokens are opaque in production**: `workers-oauth-provider` issues them. Only dev tokens are HMAC JWTs. Identity therefore has to come from the tracker. The companion change `add-whoami-tool` in the `mcp-server` repo adds a `whoami` tool returning `{ id, name, role }`.

## Goals / Non-Goals

**Goals:**
- Connecting never leaves the conversation, and the interrupted task continues on its own.
- One place shows what the chatbot is connected to and as whom.

**Non-Goals:**
- Per-user connections for Cloudflare Docs or DeepWiki (they stay public).
- A generic "any MCP server needs OAuth" framework. The stub tool and status are written for the issue tracker. The status endpoint's shape allows more servers later.
- Changing token storage, refresh or encryption.
- Showing or choosing personas before login: the tracker's login page stays the place you pick one.

## Decisions

### D1. Connect request is a stub tool with `needsApproval`

When OAuth mode is on and tools are supported, the route always registers a local `connectIssueTracker` tool (no input, `needsApproval: true`). `activeTools` exposes it to the model only while the user isn't connected. Its `execute` runs on the resend after approval. By then the user is connected, so it re-checks `isConnected`, calls `whoami` and returns `{ connected: true, persona }`, or `{ connected: false }`. The model then sees the tracker tools that loaded on that same request and continues.

- Why always registered but only sometimes active: on the resend the user *is* connected. If the tool were left out entirely, the pending approved call would have no `execute` to run.
- **Spike result (task 1.1, AI SDK 7.1.1): confirmed.** With the tool registered but left out of `activeTools`, the approved call's `execute` ran once on the resend and its `tool-result` reached the model. The model was offered only the active tools. `activeTools` gating is the chosen approach.
- Alternatives:
  - A `data-connect-required` part with no tool call (a custom part plus a manual resend). It doesn't reuse the approval machinery, and the model can't see the outcome.
  - Keeping the link but opening it as a popup. That still relies on the model to write the URL, and gives no resume.

### D2. Popup, then a result page, then `BroadcastChannel`

- `/oauth/connect?mode=popup` stores `mode` in `PendingLogin`.
- In popup mode `/oauth/callback` (and its error paths) returns a small HTML page instead of a 302. The page posts `{ type: "issue-tracker", result: "connected" | "denied" | "error", message? }` on `BroadcastChannel("connections")` and calls `window.close()`. It also has a "You can close this window" fallback for when closing isn't allowed.
- The page is served from our origin with no-store and a strict CSP (inline script by hash).
- Why `BroadcastChannel` over `window.opener.postMessage`: the tracker's login page may set `Cross-Origin-Opener-Policy`, which cuts the link back to the opener. The callback is same-origin with every app tab, so a channel reaches them all regardless. That also gives cross-tab updates (spec: Connection state shared across tabs) for free.
- The popup is opened synchronously in the click handler, so it's a user gesture. If `window.open` returns null, the page falls back to `location.assign("/oauth/connect?return_to=/c/<id>")`, today's same-tab flow. That path continues with the card still pending: on load the card sees `connected` from `/api/connections` and approves itself.
- The frontend also polls `popup.closed` to notice a popup closed without a message, and returns the card to idle.

### D3. Identity comes from `whoami`, cached per owner

- `GET /api/connections` (in the new `routes/connections.ts`) builds:
  `{ servers: [{ name, title, status: "connected"|"not_connected"|"unavailable"|"public", identity?: { id, name, role }, canManage }] }`.
- For the tracker it loads the tracker with the user's credential and calls `whoami` through the raw loader. The result is cached per owner for 60 s, and the cache is cleared on connect, callback and disconnect.
- A missing `whoami` tool means `identity` is left out. A load failure means `unavailable`.
- In dev-token mode `canManage` is false and the identity still comes from `whoami`, so both modes share one code path.
- Why not decode the token: tokens are opaque in production (Context). Reading identity from the resource server is the correct OAuth client behaviour.

### D4. One frontend connection store

`lib/connections.ts` exports a hook backed by a module-level store:
- It fetches `/api/connections` once, then again on any `BroadcastChannel("connections")` message and on window focus.
- It exposes `connect()`, which opens the popup and resolves on the channel message or when the popup closes, plus `disconnect()` and `switchUser()`.
- Disconnect and switch user are disconnect followed by connect. Each posts on the channel itself, so other tabs refresh.

Both `ConnectionsMenu` (header, next to `UserButton`) and `ConnectCard` use this hook. A pending card approves its tool call when the store goes to `connected`. That covers a connect made from another tab or from the menu.

### D5. Prompt change

Remove the connect-link sentence, and `connectUrl` from the prompt input. When not connected, the prompt tells the model: "the issue tracker isn't connected; if the user needs it, call `connectIssueTracker` and wait". Bump `SYSTEM_PROMPT_VERSION`. The "temporarily unavailable" branch (`issueTrackerDown`) is unchanged.

### D6. The sign-in guard follows Clerk's handshake on page navigations

Found while verifying the popup (task 3.2). `/oauth/connect` and `/oauth/callback` are page navigations, and Clerk answers some of them with a "handshake" instead of a session: when the `Referer` is another site (the callback always comes from the tracker's login page) or the session cookie has expired (nothing refreshes it while the user is on the tracker's page). `requireUser` used to turn that into a 401, so the callback failed in every environment.

- `authenticateWithClerk` returns the user id together with Clerk's response headers. When those carry a `Location`, `requireUser` answers 307 with them. Clerk checks the session and sends the browser back to the same URL, where the request passes. Cookies Clerk sets while resolving the handshake are appended to the route's response.
- The callback's `code` and `state` survive the round trip because Clerk returns to the full URL. Clerk counts redirects in a cookie and gives up after 3, so it can't loop.
- Fetches are never eligible for a handshake, so `/api` calls still answer 401 and `apiFetch` sends the user to sign in.
- In development the Vite proxy must pass `X-Forwarded-Host`/`-Proto` for `/oauth` (`xfwd`). Without them Clerk sees the backend's origin, so even a navigation from `localhost:5173` counts as cross-site, and the handshake would return to the wrong origin.
- Alternative: strip `Referer` before calling Clerk. Simpler, but it doesn't fix the expired cookie, and it works around Clerk instead of using it.

### D7. Continuing after an answered connect card

Found in the browser check (task 4.4). Three gaps in the resend that follows the card:

- **Model without tools.** The approved (or declined) call runs at the start of the resend, which needs a model with tools. When the picker is on one without (a page reload restores the saved choice), the AI SDK fails with `MissingToolResultsError` and the user sees "Something went wrong". The route now answers 400 naming the model and asking for one that supports tools, before it claims the chat or loads tools. The error line offers Continue, which calls `sendMessage()` with no message: the AI SDK resends the answered step, now on the selected model. This covers MCP confirmations too.
- **Follow-ups.** The route built the follow-up call's messages from `result.response.messages`, which covers only the last step and leaves out the result of the call approved before the request. The tool call then had no result, the follow-up call failed and was dropped silently after every approval continuation (connect card and MCP confirmations). It now uses `result.responseMessages`, which includes those initial results and every step.
- **Decline wording.** After Not now the model told the user to click the Connect button, which the card no longer shows. The denial reason now says the button is gone, and the prompt's decline rule says not to point at it and that the Connections menu is there for later.

## Risks / Trade-offs

- [Auto-continue in a background tab when another tab connects] → Only a card that is still pending approves itself. It's the user's own conversation, and the resend is the same one a click would have sent.
- [Popup blockers in strict browsers] → Opened in the click handler, with the same-tab fallback in D2.
- [The hosted tracker doesn't have `whoami` yet when the chatbot deploys] → Identity is optional (spec scenario "Tracker without identity support"). Deploy the tracker first anyway.
- [Approval resend skips `execute` because the tool is inactive] → Spike 1.1 checks it before UI work, with the fallback in D1.
- [The model never calls the stub and still writes prose] → An eval case in its own suite (`datasets/connect.yaml`) asserts that the `connectIssueTracker` call is made for an unconnected user asking for issues.
- [The result page leaking info] → It carries only the result and a generic message, never tokens or codes.

## Migration Plan

1. Ship `add-whoami-tool` in `mcp-server`, deploy the hosted tracker, and push the new course tag.
2. Bump `ISSUE_TRACKER_REF` in `.github/workflows/evals.yml`.
3. Deploy the chatbot. Rollback is redeploying the previous Worker: no schema or secret changes, and existing tokens stay valid.
