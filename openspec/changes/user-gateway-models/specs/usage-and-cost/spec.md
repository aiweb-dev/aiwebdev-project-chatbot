# Spec Delta

## MODIFIED Requirements

### Requirement: Cached repeats
Requests eligible for gateway caching SHALL be served from the user's gateway cache when repeated, and cached tokens SHALL be reported as such.

#### Scenario: Repeated prompt
- **WHEN** the same eligible request is sent twice
- **THEN** the second response reports cached tokens, and its estimated cost is lower

## REMOVED Requirements

### Requirement: Per-conversation token cap
**Reason**: Each user now pays through their own AI Gateway, which can enforce its own spend and rate limits. An app-side cap would only limit the user's own budget.
**Migration**: Remove `CHAT_TOKEN_CAP` and the stored per-conversation token total. Document AI Gateway spend limits and rate limiting as the way to cap spend.
