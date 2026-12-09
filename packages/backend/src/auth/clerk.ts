import { createClerkClient } from "@clerk/backend";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types";
import { errorMessage } from "../logging";

/** Public on purpose: the issue tracker fetches it without a login. */
export const PUBLIC_PATHS = ["/oauth/client-metadata.json"];

/**
 * The Clerk user id a request acts for (null when unauthenticated), plus any
 * headers Clerk wants on the response: cookies, and on a page navigation that
 * needs a handshake, a `Location` to redirect to.
 */
export type AuthResult = { userId: string | null; headers?: Headers };

export type Authenticator = (request: Request, env: AppEnv["Bindings"]) => Promise<AuthResult>;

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
  const headers = state.headers;
  if (!state.isAuthenticated) return { userId: null, headers };
  const auth = state.toAuth();
  // Session tokens carry `userId`; a user-owned API key's `subject` is the user id.
  const id = ("userId" in auth ? auth.userId : null) ?? ("subject" in auth ? auth.subject : null);
  return { userId: typeof id === "string" && id.startsWith("user_") ? id : null, headers };
};

/**
 * Every /api and /oauth route needs a signed-in user, except the public client
 * metadata. Sets `userId` for the routes behind it.
 *
 * Page navigations (the issue-tracker login's /oauth/connect and
 * /oauth/callback) can get a Clerk handshake instead: Clerk asks for one when
 * the navigation came from another site (the tracker's login page) or the
 * session cookie has expired. The guard follows it with a redirect, and Clerk
 * sends the browser back to the same URL signed in. Fetches never get one, so
 * /api calls still answer 401.
 */
export function requireUser(authenticate: Authenticator = authenticateWithClerk): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (PUBLIC_PATHS.includes(c.req.path)) return next();
    const log = c.get("log");
    let result: AuthResult = { userId: null };
    let failure: string | undefined;
    try {
      result = await authenticate(c.req.raw, c.env);
    } catch (error) {
      failure = errorMessage(error);
    }
    if (result.headers?.get("location")) return new Response(null, { status: 307, headers: result.headers });
    if (!result.userId) {
      log?.set({ auth: { ok: false, reason: failure ?? "no valid session or API key" } });
      return c.json({ error: "auth_required" }, 401);
    }
    c.set("userId", result.userId);
    log?.set({ user: { id: result.userId } });
    await next();
    // Cookies Clerk set while resolving a handshake.
    for (const cookie of result.headers?.getSetCookie() ?? []) c.res.headers.append("Set-Cookie", cookie);
  };
}
