# Spec Delta

## ADDED Requirements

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
