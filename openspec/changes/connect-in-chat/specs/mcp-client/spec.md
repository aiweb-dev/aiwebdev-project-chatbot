# Spec Delta

## ADDED Requirements

### Requirement: Connection requested in chat
When a deployed user hasn't connected the issue tracker, the chat SHALL offer the model a connect request that pauses for the user's approval. The system prompt MUST NOT contain a connect URL. Once the user connects and approves, the conversation SHALL continue with the issue-tracker tools available, without the user repeating their request.

#### Scenario: Task continues after connecting
- **WHEN** an unconnected user asks to list their issues, the model requests a connection, and the user connects
- **THEN** the chat resends automatically, the issue-tracker tools are available on that request, and the model lists the issues

#### Scenario: Follow-ups after connecting
- **WHEN** the conversation continues after the user approved the connect request
- **THEN** the follow-up suggestion call sees the connect result along with the answer, and the answer ends with follow-up suggestions

#### Scenario: User declines
- **WHEN** the user chooses not to connect
- **THEN** the model is told the user declined, the issue-tracker tools stay unavailable, and the model doesn't tell the user to click a Connect button

#### Scenario: Already connected
- **WHEN** a connected user sends a message
- **THEN** the model is not offered the connect request

### Requirement: Popup connection completes in place
Connecting from the chat SHALL run the tracker login in a popup window. When the login finishes, successfully or not, the callback SHALL notify every open tab of the app and close the popup, so the tab that asked doesn't reload or navigate. If the popup can't be opened, connecting SHALL fall back to a same-tab login that returns to the conversation.

#### Scenario: Popup login succeeds
- **WHEN** the user completes the tracker login in the popup
- **THEN** the popup closes, and the original tab learns the tracker is connected without reloading

#### Scenario: Login denied
- **WHEN** the user denies consent on the tracker's page
- **THEN** the popup closes, the original tab learns the connection was not made, and the tracker stays unconnected

#### Scenario: Popup blocked
- **WHEN** the browser blocks the popup
- **THEN** the login runs in the same tab and returns to the same conversation

#### Scenario: Returning from the tracker's login page
- **WHEN** the tracker's login page sends a signed-in user back to the callback, which the app's sign-in provider asks to re-check because it came from another site or the session cookie expired during the login
- **THEN** the app follows the provider's re-check and returns to the callback, and the connection completes instead of failing as unauthenticated

### Requirement: Connection status endpoint
`GET /api/connections` SHALL list each configured MCP server with its connection status for the signed-in user: connected, not connected, unavailable, or public (needs no sign-in). It MUST NOT return any token. `POST /oauth/disconnect` SHALL remove the user's issue-tracker connection.

#### Scenario: Unconnected user
- **WHEN** a deployed user who hasn't connected the tracker calls `GET /api/connections`
- **THEN** the issue tracker is listed as not connected, and Cloudflare Docs and DeepWiki as public

#### Scenario: Tracker down
- **WHEN** a connected user's tracker can't be reached
- **THEN** the issue tracker is listed as unavailable

#### Scenario: No tokens in the response
- **WHEN** a connected user calls `GET /api/connections`
- **THEN** the response contains no access or refresh token

### Requirement: Tracker identity
For a connected issue tracker, the connection status SHALL include the persona the chatbot acts as (id, display name) and its role, as reported by the tracker itself. The chatbot MUST NOT read identity from the access token. When the tracker doesn't report an identity, the status SHALL say connected with an unknown identity, not fail.

#### Scenario: Connected as a member
- **WHEN** a user connected as Bob calls `GET /api/connections`
- **THEN** the issue tracker entry shows persona `user-bob`, name "Bob", role `member`

#### Scenario: Tracker without identity support
- **WHEN** the connected tracker doesn't report an identity
- **THEN** the issue tracker is listed as connected with no identity

#### Scenario: Development persona
- **WHEN** a developer runs locally with dev tokens as `user-carol`
- **THEN** the issue tracker entry shows Carol with role `viewer`

## MODIFIED Requirements

### Requirement: Issue tracker credentials when deployed
In a deployed environment, each user SHALL connect the issue tracker with a browser login as one of its personas. The chatbot SHALL register as an OAuth client by Client ID Metadata Document, falling back to dynamic client registration. It SHALL keep each user's refresh token server-side and send a valid access token with their issue-tracker calls. A user who hasn't connected SHALL be asked to connect in the chat, not shown an error.

#### Scenario: Not yet connected
- **WHEN** a deployed user's request would use an issue-tracker tool before they have connected
- **THEN** the issue-tracker tools are unavailable and the assistant requests a connection, which the chat shows as a connect card

#### Scenario: Expired access token
- **WHEN** a connected user's access token has expired but their refresh token is valid
- **THEN** the chatbot refreshes it and the call succeeds

#### Scenario: Tokens never reach the browser
- **WHEN** a user has connected the issue tracker
- **THEN** no access or refresh token is sent to the browser
