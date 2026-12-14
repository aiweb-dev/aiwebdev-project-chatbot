# Spec Delta

## ADDED Requirements

### Requirement: Readable reasoning from hosted thinking models
When a catalogued hosted model thinks (its effort is not `off`), the stream SHALL include reasoning parts carrying readable text: a summary for Anthropic models, a reasoning summary for OpenAI reasoning models. Reasoning parts SHALL be saved with the message like other parts.

#### Scenario: Claude thinking at medium effort
- **WHEN** a request uses `anthropic/claude-sonnet-5-5` with effort `medium` and the model thinks before answering
- **THEN** the stream contains reasoning parts with non-empty text before the answer's text

#### Scenario: GPT-6 Luna
- **WHEN** a request uses `openai/gpt-6-luna` with effort `high`
- **THEN** the stream contains reasoning parts with the model's reasoning summary

#### Scenario: Thinking off
- **WHEN** a request uses `anthropic/claude-haiku-5-5` with effort `off`
- **THEN** the stream contains no reasoning parts

### Requirement: Thinking off is accepted by every model that offers it
A model that lists `off` among its effort levels SHALL answer a request with effort `off` without a provider error, using the provider's own way of turning thinking off or minimizing it.

#### Scenario: Claude Sonnet 5.5 with thinking off
- **WHEN** a request uses `anthropic/claude-sonnet-5-5` with effort `off`
- **THEN** the reply streams normally, with no thinking before the first tool call or answer

#### Scenario: Claude Haiku 5.5 with thinking off
- **WHEN** a request uses `anthropic/claude-haiku-5-5` with effort `off`
- **THEN** the reply streams normally with thinking disabled
