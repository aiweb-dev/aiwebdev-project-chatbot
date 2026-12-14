# Spec Delta

## ADDED Requirements

### Requirement: Response progress indicator
While a reply is in flight and the latest assistant output shows no part that is still streaming, the conversation SHALL show a progress row below the last message. It SHALL read "Thinking…" before the reply's first part, "Running <tool>…" while a tool call waits for its output, and "Working…" otherwise. The row SHALL disappear once a reasoning or text part streams, or the reply ends.

#### Scenario: Before the first part
- **WHEN** the user sends a message and no part of the reply has arrived
- **THEN** a "Thinking…" row shows below the user's message

#### Scenario: First text arrives
- **WHEN** the first text of the reply streams in
- **THEN** the progress row is removed and the text shows in its place

#### Scenario: Tool running
- **WHEN** the model has called `cf-docs_search_docs` and its output hasn't arrived
- **THEN** the row reads "Running cf-docs_search_docs…"

#### Scenario: Between agent steps
- **WHEN** a tool's output has arrived and the next step hasn't produced a part yet
- **THEN** the row reads "Working…"

#### Scenario: Waiting for the user
- **WHEN** the reply has paused for a confirmation or connect card
- **THEN** no progress row is shown

### Requirement: Progress announced to assistive technology
The progress row SHALL be in a polite live region, so screen readers announce that a reply is in progress, and SHALL respect the user's reduced-motion setting.

#### Scenario: Screen reader user sends a message
- **WHEN** a screen reader user sends a message
- **THEN** the screen reader announces that the assistant is thinking

#### Scenario: Reduced motion
- **WHEN** the user's system asks for reduced motion
- **THEN** the progress row shows without its shimmer animation

### Requirement: Reasoning without visible text
A reasoning part whose text is empty SHALL render as a single non-expandable line, reading "Thinking" while it streams and "Thought" (with its duration when known) after. It MUST NOT render an empty collapsible panel.

#### Scenario: Provider omits thinking text
- **WHEN** a reasoning part finishes with empty text
- **THEN** a "Thought for Ns" line shows and there is nothing to expand

#### Scenario: Summarized thinking
- **WHEN** a reasoning part has text
- **THEN** it renders as the existing collapsible trace

## MODIFIED Requirements

### Requirement: Conversation controls
The conversation SHALL offer a scroll-to-bottom button and, once there is at least one message, a download button for the conversation. The submit button SHALL reflect the streaming status. While a reply is in flight, the submit button SHALL act as a stop button that ends the reply. A stopped reply SHALL stay on the page as far as it got and SHALL be marked as stopped.

#### Scenario: Download available
- **WHEN** the conversation has messages
- **THEN** a download button is shown

#### Scenario: Stop a reply
- **WHEN** the user presses the stop button while a reply streams
- **THEN** the reply stops growing, keeps the text it already showed with a "Stopped" marker, no suggestion chips appear, and the input accepts a new message

#### Scenario: Stop before anything arrived
- **WHEN** the user presses the stop button while the progress row still reads "Thinking…"
- **THEN** the progress row disappears and the user's message stays, with no reply under it
