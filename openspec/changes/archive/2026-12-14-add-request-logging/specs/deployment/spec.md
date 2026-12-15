# Spec Delta

## MODIFIED Requirements

### Requirement: Production configuration
Production vars SHALL set `MCP_IMPL` to `raw`, `GUARDRAIL_TIER` to `simple`, `SANDBOX_PROVIDER` to `e2b`, the Clerk publishable key of the production instance, and the course website's AI settings URL. The Worker SHALL have a Workers AI binding and observability logs enabled, with invocation logs disabled because each request writes its own record (see `request-logging`). Ollama is reached only at each user's own saved Ollama host.

#### Scenario: Ollama unavailable at the edge
- **WHEN** the app runs in production
- **THEN** guardrails do not use the `local` tier, and Ollama models are offered only to users whose saved Ollama host is reachable from the Worker

#### Scenario: One log entry per request
- **WHEN** the deployed Worker handles an `/api` request
- **THEN** Workers Logs holds that request's record and no separate invocation log entry for it
