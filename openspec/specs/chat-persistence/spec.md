# chat-persistence Specification

## Purpose

Keeps conversations across reloads and devices for each signed-in user, lists them in a history sidebar, and reconnects each conversation to the workflows it started.

## Requirements

### Requirement: Conversations are stored per user
Every conversation SHALL be stored with its messages, title and owner, where the owner is the signed-in user's Clerk user id. Users SHALL only be able to read and continue their own conversations, in every environment. Conversations stored before this change under Cloudflare Access identities or the local user SHALL be discarded.

#### Scenario: Reload restores the conversation
- **WHEN** a user reloads the page on an existing conversation
- **THEN** every message, including tool, reasoning and workflow parts, is shown again

#### Scenario: Another user's conversation
- **WHEN** a signed-in user requests a conversation they don't own, locally or deployed
- **THEN** the request is refused

#### Scenario: Same user on the website's account
- **WHEN** a learner signs in on another device with the same course account
- **THEN** their conversations are listed there too

### Requirement: History sidebar
The UI SHALL list the user's conversations by title, most recent first, grouped by day, and SHALL let them open one or start a new conversation.

#### Scenario: Open a past conversation
- **WHEN** a user picks a conversation in the sidebar
- **THEN** it opens with its messages, and new messages continue it

#### Scenario: New conversation
- **WHEN** a user starts a new conversation
- **THEN** an empty conversation opens, and it appears in the sidebar once it has a title

### Requirement: Workflows reconnect to their conversation
Each workflow instance started from a conversation SHALL be linked to it, so reopening the conversation shows the instance's current status.

#### Scenario: Pending approval after reopening
- **WHEN** a user reopens a conversation whose bug-report workflow is waiting for approval
- **THEN** the approval card is shown and still accepts a decision

### Requirement: Interrupted replies are saved as they stood
When the client stops a reply or disconnects while it streams, the backend SHALL stop generating it and SHALL save the conversation with the reply as far as it got. A save for an interrupted reply MUST NOT land after, and overwrite, a later turn of the same conversation.

#### Scenario: User stops a reply
- **WHEN** a user stops a reply after part of its text has streamed, then reopens the chat
- **THEN** the chat shows that partial reply, ending at most a few words past where it stopped on screen (text already on its way when the user pressed Stop), and nothing the model would have written after that

#### Scenario: Tab closed mid-reply
- **WHEN** a user closes the tab while a reply streams
- **THEN** generation stops, and reopening the chat shows the reply up to about the point the tab closed

#### Scenario: Next message right after a stop
- **WHEN** a user stops a reply and immediately sends another message
- **THEN** the saved conversation contains the partial reply, the new message and its answer, in order

#### Scenario: Stopped during a tool call
- **WHEN** a user stops a reply while a tool call is still running, then sends another message
- **THEN** the saved call is marked as stopped by the user, and the next message is answered normally

#### Scenario: Stopped before any output
- **WHEN** a user stops a reply before the model produced anything
- **THEN** the saved conversation ends with the user's message, and the chat is listed in the sidebar under a title taken from that message
