# Spec Delta

## MODIFIED Requirements

### Requirement: Tier selection
The guardrail tier SHALL be chosen by `GUARDRAIL_TIER`: `simple` (regex plus OpenAI Moderation API, called through the signed-in user's AI Gateway), `local` (Llama Guard 3 1B via Ollama at `OLLAMA_BASE_URL`), `cloud` (Llama Guard 3 8B via Cloudflare Workers AI), or `none`. Unset SHALL mean `none`.

#### Scenario: Guardrails disabled
- **WHEN** `GUARDRAIL_TIER` is unset or `none`
- **THEN** the model runs unwrapped with no safety checks

#### Scenario: Production tier
- **WHEN** the Worker is deployed
- **THEN** `GUARDRAIL_TIER` is `simple`

#### Scenario: Moderation on the user's gateway
- **WHEN** a user's message is checked with tier `simple`
- **THEN** the moderation request appears in that user's gateway logs and no app-held OpenAI key is used

#### Scenario: Gateway without OpenAI access
- **WHEN** the user's gateway can't serve the moderation request
- **THEN** the regex check still applies, the moderation error is logged, and the request proceeds
