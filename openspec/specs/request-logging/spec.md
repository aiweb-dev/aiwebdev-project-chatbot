# request-logging Specification

## Purpose

Gives operators one structured, redacted record per backend request and per bug-report workflow step in Workers Logs, so that a request's outcome, its context and everything that went wrong along the way can be found with a single query.

## Requirements

### Requirement: One record per request
Every request handled under `/api/*` or `/oauth/*` SHALL produce exactly one structured record when it finishes, including requests that fail authentication or throw. Signals raised while handling the request SHALL be fields of that record, not separate log lines.

#### Scenario: Ordinary request
- **WHEN** a signed-in user calls `GET /api/models`
- **THEN** exactly one record is written for that request

#### Scenario: Unauthenticated request
- **WHEN** a request to `/api/chats` has no valid Clerk session or API key
- **THEN** one record is written with status 401 and the authentication failure reason, and no other log line is written for it

### Requirement: Records for streamed responses
For a streamed response, the record SHALL be written after the stream ends, so that it includes fields set after the response started (usage, follow-ups, save outcome).

#### Scenario: Chat answer streams
- **WHEN** a `POST /api/chat` answer finishes streaming and the chat is saved
- **THEN** the request's record includes the message usage and the save outcome

### Requirement: Common request fields
Each request record SHALL include the method, route path, response status, duration in milliseconds, a request id and the environment (`ENVIRONMENT`). It SHALL include the Clerk user id when the request was authenticated.

#### Scenario: Authenticated request fields
- **WHEN** a signed-in user's request completes
- **THEN** its record has method, path, status, duration, request id, environment and user id

### Requirement: Chat request fields
A `POST /api/chat` record SHALL include the chat id (when given), the model id and effort, whether the chat was saved, and the message usage (input, cached input, output and reasoning tokens, cost, and whether calls were gateway cache hits) with the same values written to `metadata.usage`. The chat id is the link to the chat's Langfuse session.

#### Scenario: Usage matches the saved message
- **WHEN** a chat answer is saved with `metadata.usage.cost` of 0.0012
- **THEN** the request record's usage cost is 0.0012

#### Scenario: Unknown price
- **WHEN** the model has no registry price
- **THEN** the record's cost is null, not 0

#### Scenario: Save fails
- **WHEN** saving the chat to D1 fails
- **THEN** the record marks the save as failed with the error message and a level of error

### Requirement: Tool source fields
A chat request record SHALL list which MCP servers loaded tools and which were skipped, with a reason for each skipped server (timeout, error, not connected, no credential), and SHALL record a tool skipped for an invalid definition.

#### Scenario: Server times out
- **WHEN** `deepwiki` times out while the other servers load
- **THEN** the record lists `deepwiki` as skipped with reason timeout and the others as loaded

### Requirement: Guardrail fields
A chat request record SHALL include the guardrail tier and, when content is blocked, the flagged categories. A moderation check that is skipped or fails open SHALL be recorded with its reason. The categories SHALL appear only in the record, never in the response.

#### Scenario: Input blocked
- **WHEN** the guardrail flags the input as `INJECTION`
- **THEN** the record has the guardrail marked blocked with category `INJECTION`, and the reply does not name the category

#### Scenario: Moderation fails open
- **WHEN** the moderation request returns an HTTP error
- **THEN** the request proceeds and the record has the moderation error with a level of warn

### Requirement: Issue-tracker auth fields
When a request uses issue-tracker credentials, its record SHALL note whether the tokens were refreshed, and whether they were dropped because they could not be decrypted or the refresh was refused.

#### Scenario: Undecryptable tokens
- **WHEN** a user's stored tokens can't be decrypted
- **THEN** the record notes the tokens were dropped with that reason

### Requirement: Workflow step records
Each bug-report workflow step attempt SHALL produce one record with the instance id, step name, attempt outcome, duration, starter user id and originating chat id. A failed attempt SHALL include the error. Records SHALL NOT include the pasted log, the redacted log or the draft text.

#### Scenario: Filing retried
- **WHEN** the `file` step fails once and then succeeds
- **THEN** two records are written for `file`, the first with the error and the second successful, both with the same instance id

### Requirement: Secrets never logged
No record SHALL contain the AI Gateway token, issue-tracker access or refresh tokens, Clerk session tokens or API keys, cookies, `Authorization` or `cf-aig-authorization` header values, or `TOKEN_ENCRYPTION_KEY`. In production, email addresses, bearer tokens and JWTs appearing in record values SHALL be masked.

#### Scenario: Gateway auth failure
- **WHEN** a chat request fails because the user's gateway token is refused
- **THEN** the record has the error, and no part of the token appears anywhere in it

#### Scenario: Email in an error message
- **WHEN** an error message recorded in production contains `alice@example.com`
- **THEN** the record shows the address masked

### Requirement: Content not logged
Records SHALL NOT contain message text, prompts, model output, tool inputs or tool results. Those stay in Langfuse traces.

#### Scenario: Chat record content
- **WHEN** a user asks a question and the answer streams
- **THEN** the request record has neither the question nor the answer text

### Requirement: Output format by environment
Records SHALL be written to the Worker console as single-line JSON when `ENVIRONMENT` is `production`, and MAY be pretty-printed in development. The choice of format and redaction SHALL be based on `ENVIRONMENT`, not `NODE_ENV`.

#### Scenario: Production output
- **WHEN** the deployed Worker handles a request
- **THEN** the record appears in Workers Logs as one JSON object whose fields can be queried

#### Scenario: NODE_ENV unset in production
- **WHEN** `ENVIRONMENT` is `production` and `NODE_ENV` is not set
- **THEN** records are still JSON with redaction on

### Requirement: Logging never breaks a request
A failure while building or writing a record SHALL NOT change the response, its status or a workflow step's result.

#### Scenario: Record serialization fails
- **WHEN** writing the record throws
- **THEN** the client still gets the same response it would have received
