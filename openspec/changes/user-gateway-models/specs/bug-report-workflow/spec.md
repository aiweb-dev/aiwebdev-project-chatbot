# Spec Delta

## MODIFIED Requirements

### Requirement: Structured bug draft
The workflow SHALL draft the report as structured output matching a schema with a title, summary, steps to reproduce, severity and component, using the model and effort selected in the conversation that started it, called through the starting user's own gateway or Ollama host. A draft that fails the schema SHALL be retried by the workflow, not filed. The workflow's stored parameters MUST NOT contain any credential.

#### Scenario: Valid draft
- **WHEN** the draft step completes
- **THEN** its output has every schema field, and the workflow card shows the title and severity

#### Scenario: Draft on the chosen model
- **WHEN** a user chatting with `anthropic/claude-sonnet-5-5` at effort `low` starts a bug report
- **THEN** the draft is produced by that model at that effort, and the call appears in that user's gateway logs

#### Scenario: Gateway disconnected while waiting to retry
- **WHEN** the user removes their gateway connection before the draft step succeeds
- **THEN** the draft step fails with an error saying the gateway is not connected, and nothing is filed

### Requirement: Durable approval
The workflow SHALL pause until the user approves, edits and approves, or rejects the draft, for up to 24 hours. The pause SHALL survive page refreshes, Worker restarts and deploys. Only the user who started the instance SHALL be able to decide, in every environment.

#### Scenario: Refresh while waiting
- **WHEN** the user refreshes the page while the workflow waits for approval
- **THEN** the workflow is still waiting, and its status can be read by instance id

#### Scenario: Reject
- **WHEN** the user rejects the draft
- **THEN** the workflow ends with status `rejected` and nothing is filed

#### Scenario: Timeout
- **WHEN** 24 hours pass without a decision
- **THEN** the workflow ends with status `expired` and nothing is filed

#### Scenario: Another user decides
- **WHEN** a signed-in user who did not start the instance submits a decision, locally or deployed
- **THEN** the decision is refused
