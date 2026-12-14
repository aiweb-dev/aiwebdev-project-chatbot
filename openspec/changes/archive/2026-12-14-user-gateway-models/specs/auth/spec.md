# Spec Delta

## ADDED Requirements

### Requirement: In-app Clerk sign-in
The app SHALL sign users in with Clerk, using the same Clerk instance as the course website in each environment: the development instance locally and the production instance when deployed.

#### Scenario: Same account as the website
- **WHEN** a learner who has an ai-web.dev account signs in to the chatbot with the same credentials
- **THEN** they are signed in as the same Clerk user the website knows

### Requirement: Session carried over from the website
On the production domain, a user already signed in on the course website SHALL be signed in to the chatbot without signing in again.

#### Scenario: Arriving from the website
- **WHEN** a learner signed in on `ai-web.dev` opens `chatbot.course-projects.ai-web.dev`
- **THEN** the chat opens signed in as that learner, with no sign-in form

### Requirement: Sign-in page
The chatbot SHALL have its own sign-in page. A signed-out visitor SHALL see it instead of the chat, and after signing in SHALL return to the page they asked for.

#### Scenario: Signed-out deep link
- **WHEN** a signed-out visitor opens `/c/<chatId>`
- **THEN** the sign-in page is shown, and after signing in the visitor lands on `/c/<chatId>`

### Requirement: Signing out
The header SHALL offer a user menu with a sign-out action.

#### Scenario: Sign out
- **WHEN** a signed-in user chooses sign out
- **THEN** the sign-in page is shown and API requests are refused until they sign in again

### Requirement: API routes require authentication
Every `/api/*` route and every `/oauth/*` route except the OAuth client metadata document SHALL require a valid Clerk session or a Clerk API key. A request without one MUST get HTTP 401 with `{ "error": "auth_required" }`, and no model, tool or database work SHALL run.

#### Scenario: Signed-out API call
- **WHEN** a request without a Clerk session or API key posts to `/api/chat`
- **THEN** the response is 401 `{ "error": "auth_required" }` and no model is called

#### Scenario: Client metadata stays public
- **WHEN** the issue tracker fetches the chatbot's OAuth client metadata without credentials
- **THEN** it receives the JSON document

### Requirement: API keys for automation
The API SHALL accept a Clerk API key in the `Authorization: Bearer` header in place of a session. The request SHALL act as the user who owns the key.

#### Scenario: Eval run
- **WHEN** the eval provider posts to `/api/chat` with a valid Clerk API key for the CI user
- **THEN** the request is served as the CI user, with the CI user's gateway

#### Scenario: Revoked key
- **WHEN** a request carries a revoked API key
- **THEN** the response is 401

### Requirement: User identity
The authenticated user's identity SHALL be their Clerk user id. It SHALL own conversations, issue-tracker connections and bug reports, and SHALL select the AI Gateway credentials used for their requests.

#### Scenario: Two users
- **WHEN** two different signed-in users send messages
- **THEN** each request uses its own user's gateway and is stored under its own user

## MODIFIED Requirements

### Requirement: No bypass hostnames
The Worker's `workers.dev` URL and preview URLs MUST stay disabled, so the app is reachable only on its production hostname, where Clerk sessions are shared with the course website.

#### Scenario: workers.dev request
- **WHEN** someone requests the Worker's `workers.dev` hostname
- **THEN** the Worker is not reachable there

## REMOVED Requirements

### Requirement: Edge-enforced login
**Reason**: Login moves into the app with Clerk, shared with the course website. Cloudflare Access no longer guards the hostname.
**Migration**: Delete the Cloudflare Access application for `chatbot.course-projects.ai-web.dev` after the Clerk release is live. See "In-app Clerk sign-in" and "API routes require authentication".

### Requirement: Access JWT verification
**Reason**: There is no Access JWT once Access is removed.
**Migration**: Requests are authenticated with Clerk sessions or API keys. Remove `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.

### Requirement: User identity for tracing
**Reason**: The identity now comes from Clerk and is used for authorization and credentials, not only tracing.
**Migration**: See "User identity" in this spec and "Sessions and users" in `telemetry`.

### Requirement: Anonymous fallback
**Reason**: Without sign-in no models are available, so there is no anonymous mode, including in local development.
**Migration**: Sign in locally with a user on the Clerk development instance. Automation uses a Clerk API key.

### Requirement: JWKS caching
**Reason**: Access JWKS fetching goes away with Access.
**Migration**: None needed. Clerk session verification is covered by "API routes require authentication".
