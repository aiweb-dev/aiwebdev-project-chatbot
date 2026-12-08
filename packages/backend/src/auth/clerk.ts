import { createClerkClient } from "@clerk/backend";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types";
import { errorMessage } from "../logging";

/** Resolves a request to the Clerk user id it acts for, or null when unauthenticated. */
export type Authenticator = (request: Request, env: AppEnv["Bindings"]) => Promise<string | null>;

/**
 * Accepts a Clerk session token (browser) or API key (evals, scripts).
 */
export const authenticateWithClerk: Authenticator = async (request, env) => {
  const clerk = createClerkClient({
    secretKey: env.CLERK_SECRET_KEY,
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
  });
  const state = await clerk.authenticateRequest(request, {
    acceptsToken: ["session_token", "api_key"],
  });
  if (!state.isAuthenticated) return null;
  const auth = state.toAuth();
  // Session tokens carry `userId`; a user-owned API key's `subject` is the user id.
  const id = ("userId" in auth ? auth.userId : null) ?? ("subject" in auth ? auth.subject : null);
  return typeof id === "string" && id.startsWith("user_") ? id : null;
};

/**
 * Every /api route needs a signed-in user. Sets `userId` for the routes behind it.
 */
export function requireUser(authenticate: Authenticator = authenticateWithClerk): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const log = c.get("log");
    let userId: string | null = null;
    let failure: string | undefined;
    try {
      userId = await authenticate(c.req.raw, c.env);
    } catch (error) {
      failure = errorMessage(error);
    }
    if (!userId) {
      log?.set({ auth: { ok: false, reason: failure ?? "no valid session or API key" } });
      return c.json({ error: "auth_required" }, 401);
    }
    c.set("userId", userId);
    log?.set({ user: { id: userId } });
    return next();
  };
}
