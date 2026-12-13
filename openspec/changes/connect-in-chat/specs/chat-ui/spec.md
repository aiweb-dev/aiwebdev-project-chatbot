# Spec Delta

## ADDED Requirements

### Requirement: Connect card
When the assistant requests an issue-tracker connection, the conversation SHALL show a card naming the issue tracker with Connect and Not now actions. Connect SHALL start the popup login. On success the card SHALL show "Connected as <name> (<role>)" and continue the conversation. Not now SHALL decline. A failed or cancelled login SHALL leave the card pending so the user can try again.

#### Scenario: Connect from the card
- **WHEN** the user clicks Connect and completes the login
- **THEN** the card shows the connected persona and role, and the assistant continues the original request

#### Scenario: Not now
- **WHEN** the user clicks Not now
- **THEN** the card shows that the connection was declined, and the assistant answers without the issue tracker

#### Scenario: Login cancelled
- **WHEN** the user closes the popup or denies consent
- **THEN** the card stays pending with Connect available again

#### Scenario: Reopened conversation
- **WHEN** a saved conversation with an answered connect card is reopened
- **THEN** the card shows its final state and offers no actions

#### Scenario: Continuing on a model without tools
- **WHEN** the user has answered the card and the chat continues on a model that can't use tools
- **THEN** the chat says to pick a model that supports tools and offers Continue, which resends the answered step on the selected model

### Requirement: Connections menu
The header SHALL have a Connections menu listing each MCP server and its status from the connection status endpoint. For a connected issue tracker it SHALL show the persona's name and role, with Switch user and Disconnect. For an unconnected one it SHALL offer Connect. Public servers SHALL be marked as needing no sign-in.

#### Scenario: Viewing the active persona
- **WHEN** a user connected as Alice opens the Connections menu
- **THEN** the issue tracker entry shows "Alice" and "admin"

#### Scenario: Disconnect
- **WHEN** the user clicks Disconnect
- **THEN** the issue tracker is shown as not connected, and the next chat request offers no issue-tracker tools

#### Scenario: Switch user
- **WHEN** the user clicks Switch user and signs in as Carol
- **THEN** the menu shows Carol with role `viewer`

#### Scenario: Development mode
- **WHEN** the app runs locally with dev tokens
- **THEN** the menu shows the configured persona and role, without Connect, Switch user or Disconnect

### Requirement: Connection state shared across tabs
A connection change made in one tab (connect, switch user or disconnect) SHALL update the Connections menu and any pending connect card in every open tab of the app, without reloading.

#### Scenario: Two tabs open
- **WHEN** the user connects the tracker from the Connections menu in one tab while a connect card is pending in another
- **THEN** the other tab's menu shows the connection, and its pending card completes and continues its conversation
