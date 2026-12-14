# Proposal

## Why

Connecting the issue tracker feels like leaving the app. The model writes a markdown "Connect issue tracker" link, which Streamdown opens in a new tab. The OAuth callback then redirects that tab to a second copy of the chat, and the original tab never learns the connection worked. The user has to find the right tab and ask again. Nothing in the UI shows whether the tracker is connected, which persona the chatbot acts as, or what that persona's role allows, and the existing `POST /oauth/disconnect` has no UI at all.

## What Changes

- When the issue tracker isn't connected, the model asks for the connection by calling a `connectIssueTracker` tool that needs approval, instead of writing a link from the system prompt. The chat renders it as a **Connect card** with Connect and Not now.
- Connect opens the tracker login in a **popup**. When it finishes, `/oauth/callback` serves a small page that announces the result to every open tab of the app over a `BroadcastChannel` and then closes itself. If the popup is blocked, the same-tab redirect is used instead.
- When the connection succeeds, the card approves its tool call and `useChat` resends. The next request loads the tracker's tools, so the model continues the original task and the user doesn't retype it. Not now denies the call, and the model is told the user declined.
- A **Connections menu** in the header lists each MCP server's status. For the issue tracker it shows the acting persona and role ("Bob, member") with Connect, Switch user and Disconnect. Cloudflare Docs and DeepWiki are listed as public, needing no sign-in.
- New **`GET /api/connections`** reports per-server status, plus the tracker identity from the tracker's new `whoami` tool. It never returns tokens.
- **Depends on the issue tracker** (`mcp-server` repo, companion change `add-whoami-tool`): a `whoami` tool that returns the caller's persona id, name and role. The chatbot treats access tokens as opaque. In production they are: only dev tokens are JWTs. Until the tracker ships `whoami`, the identity is shown as unknown.
- The system prompt no longer embeds a connect URL. It tells the model to call `connectIssueTracker`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mcp-client`: the "Issue tracker credentials when deployed" requirement changes from offering a link to requesting connection in chat. New requirements cover popup completion, the connection status endpoint and the tracker identity.
- `chat-ui`: new requirements for the Connect card and the Connections menu.

## Impact

- **Backend**:
  - `routes/oauth.ts`: popup mode on `/connect`, an HTML result page from `/callback`.
  - `routes/chat.ts`: the stub tool replaces `connectUrl`, with `activeTools` gating.
  - `prompts/system.ts` (bump `SYSTEM_PROMPT_VERSION`).
  - New `routes/connections.ts`.
  - `mcp/` gains a `whoami` call with a short per-owner cache.
- **Frontend**:
  - New `components/ai-elements/connect-card.tsx` and `components/connections-menu.tsx`.
  - New `lib/connections.ts` (status fetch plus `BroadcastChannel`).
  - Part rendering in `routes/c.$chatId.tsx`.
- **Cross-repo**: needs the tracker's `whoami` tool deployed to the hosted tracker. A new course tag means bumping `ISSUE_TRACKER_REF` in `.github/workflows/evals.yml`.
- **Docs**: the AGENTS.md "Per-user OAuth" section.
- No migrations and no new secrets.
