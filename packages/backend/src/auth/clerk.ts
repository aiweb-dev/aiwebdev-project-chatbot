import { createClerkClient } from "@clerk/backend";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types";

/** Public on purpose: the issue tracker fetches it without a login. */
export const PUBLIC_PATHS = ["/oauth/client-metadata.json"];

/** Resolves a request to the Clerk user id it acts for, or null when unauthenticated. */
export type Authenticator = (request: Request, env: AppEnv["Bindings"]) => Promise<string | null>;

/**
 * Accepts a Clerk session token (browser) or API key (evals, scripts). Tokens
 * minted for another origin are refused through `authorizedParties`, so a
 * session from any other *.ai-web.dev app can't reach this one.
 */
export const authenticateWithClerk: Authenticator = async (request, env) => {
  const clerk = createClerkClient({
    secretKey: env.CLERK_SECRET_KEY,
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
  });
  const state = await clerk.authenticateRequest(request, {
    acceptsToken: ["session_token", "api_key"],
    authorizedParties: env.APP_URL ? [env.APP_URL] : undefined,
  });
  if (!state.isAuthenticated) return null;
  const auth = state.toAuth();
  // Session tokens carry `userId`; a user-owned API key's `subject` is the user id.
  const id = ("userId" in auth ? auth.userId : null) ?? ("subject" in auth ? auth.subject : null);
  return typeof id === "string" && id.startsWith("user_") ? id : null;
};

/**
 * Every /api and /oauth route needs a signed-in user, except the public client
 * metadata. Sets `userId` for the routes behind it.
 */
export function requireUser(authenticate: Authenticator = authenticateWithClerk): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (PUBLIC_PATHS.includes(c.req.path)) return next();
    let userId: string | null = null;
    try {
      userId = await authenticate(c.req.raw, c.env);
    } catch (error) {
      console.warn("Clerk authentication failed:", error instanceof Error ? error.message : "unknown error");
    }
    if (!userId) return c.json({ error: "auth_required" }, 401);
    c.set("userId", userId);
    return next();
  };
}
