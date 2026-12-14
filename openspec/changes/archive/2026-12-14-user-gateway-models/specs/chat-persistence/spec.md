# Spec Delta

## MODIFIED Requirements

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
