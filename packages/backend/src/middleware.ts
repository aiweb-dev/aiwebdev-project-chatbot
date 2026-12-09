import { HTTPException } from "hono/http-exception";
import type { Hono } from "hono";
import type { AppEnv } from "./types";
import { initTelemetry } from "./telemetry";
import { requireUser } from "./auth/clerk";
import { requestLogging } from "./logging";

// No CORS middleware: the frontend is served from the same Worker (static
// assets) in production and through the Vite proxy in dev, so /api/* is
// always same-origin. Add `hono/cors` back only if a separate origin needs access.

export function registerMiddleware(app: Hono<AppEnv>) {
  // First, so every request (a 401 included) ends in one record.
  app.use("/api/*", requestLogging());
  app.use("/oauth/*", requestLogging());
  // Hono's default handler also prints the error to the console. The request's
  // record carries it (the logging middleware reads `c.error`), so this answers
  // exactly as the default does and prints nothing.
  app.onError((error, c) => (error instanceof HTTPException ? error.getResponse() : c.text("Internal Server Error", 500)));

  app.use("/api/*", async (c, next) => {
    initTelemetry({
      LANGFUSE_PUBLIC_KEY: c.env.LANGFUSE_PUBLIC_KEY,
      LANGFUSE_SECRET_KEY: c.env.LANGFUSE_SECRET_KEY,
      LANGFUSE_BASE_URL: c.env.LANGFUSE_BASE_URL,
    });
    await next();
  });

  // Clerk sign-in is enforced here: no session or API key, no access.
  app.use("/api/*", requireUser());
  // Connecting the issue tracker (routes/oauth.ts) is per user too; only the
  // client metadata document is public.
  app.use("/oauth/*", requireUser());
}
