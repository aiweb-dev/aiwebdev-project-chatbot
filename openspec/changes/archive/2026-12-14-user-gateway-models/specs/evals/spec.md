# Spec Delta

## MODIFIED Requirements

### Requirement: Full-stack eval provider
Evals SHALL call the running backend's `POST /api/chat` (base URL from `CHATBOT_URL`, default `http://localhost:8788`) with AI SDK UI messages, authenticated with the Clerk API key in `CLERK_EVAL_API_KEY`, and SHALL use the concatenated streamed text as the output, so middleware, guardrails, tools and skills are all exercised. The provider SHALL send the same key on its workflow status and decision calls.

#### Scenario: Backend not running
- **WHEN** the eval provider cannot reach `CHATBOT_URL`
- **THEN** the test case reports an error saying the chatbot could not be reached

#### Scenario: Stream error
- **WHEN** the stream contains an error chunk
- **THEN** the output includes `[Error: <message>]`

#### Scenario: Missing API key
- **WHEN** `CLERK_EVAL_API_KEY` is not set
- **THEN** the eval run stops before any test case with a message naming the variable

### Requirement: Pull request gate
A GitHub Actions workflow SHALL run the evals only when someone opts in, either by starting it manually or by labelling a pull request to `main` with `run-evals`. A labelled pull request SHALL be re-evaluated on each push while the label stays, if it touches `packages/backend`, `packages/frontend` or `packages/evals`. Each run SHALL fail when a pass rate drops below its threshold, and upload the results.

#### Scenario: Unlabelled pull request
- **WHEN** a pull request without the `run-evals` label is opened or updated
- **THEN** the evals job is skipped

#### Scenario: Opted in
- **WHEN** the `run-evals` label is added to a pull request, or the workflow is started manually
- **THEN** the evals run

#### Scenario: What a run does
- **WHEN** an opted-in run starts
- **THEN** it starts the course's issue-tracker MCP server on port 8787, builds, starts the backend with `GUARDRAIL_TIER=simple` and the Clerk development instance's keys, and runs each suite as the CI user, whose Clerk account holds the gateway the models run on

#### Scenario: Safety regression
- **WHEN** an opted-in run has one failing safety test
- **THEN** the workflow fails
