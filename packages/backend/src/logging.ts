import { createLogger, initLogger, type ForkableLogger, type LoggerConfig } from "evlog";
import { evlog } from "evlog/hono";
import type { Context, MiddlewareHandler } from "hono";
import type { AppEnv } from "./types";

/**
 * One structured record per request (and per workflow step), written to the
 * Worker console, where Workers Logs indexes its JSON fields.
 *
 * Format and redaction come from `ENVIRONMENT`, never evlog's own `NODE_ENV`
 * detection: whether `NODE_ENV` is set in a deployed Worker isn't guaranteed,
 * and an unset one would mean pretty output with redaction off.
 */
export function loggerOptions(env: { ENVIRONMENT?: string }): LoggerConfig {
  const development = env.ENVIRONMENT === "development";
  return {
    pretty: development,
    // Second line of defense behind never setting secrets on the record:
    // built-in emails, bearer tokens, JWTs and secret-looking key names, plus
    // header-like fields.
    redact: development
      ? false
      : {
          // Not creditCard/ipv4/phone/iban: nothing here carries them, and their
          // digit patterns could mangle ids and counts.
          builtins: ["email", "jwt", "bearer", "secrets", "apiKeys", "privateKey", "urlPassword"],
          paths: ["**.authorization", "**.cookie", "**.token", "**.cf-aig-authorization"],
          // Cloudflare API tokens (the user's gateway token) inside free text.
          patterns: [/\bcf[a-z]{2}_[A-Za-z0-9]{20,}/g],
        },
    env: { service: "chatbot", environment: env.ENVIRONMENT ?? "unknown" },
  };
}

/** Configures evlog's global logger once per isolate. */
let configured = false;
export function ensureLogger(env: { ENVIRONMENT?: string }) {
  if (configured) return;
  initLogger(loggerOptions(env));
  configured = true;
}

/** Longest error message kept on a record: Workers Logs truncates large lines. */
export const MAX_ERROR_CHARS = 300;

/** An error's message, capped; never the stack or the cause chain. */
export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > MAX_ERROR_CHARS ? `${message.slice(0, MAX_ERROR_CHARS)}…` : message;
}

/**
 * Writes one record per request when it finishes (for a streamed answer, when
 * the stream ends), including 401s and errors. Registered before everything
 * else so nothing escapes it.
 *
 * A failure inside the logger never changes the response: if it breaks before
 * the route ran, the route still runs; if it breaks after, the response stands.
 */
export function requestLogging(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let called = false;
    let routeError: { error: unknown } | undefined;
    try {
      ensureLogger(c.env);
      const handler = evlog({ waitUntil: executionWaitUntil(c) });
      await handler(c, async () => {
        called = true;
        try {
          await next();
        } catch (error) {
          routeError = { error };
          throw error;
        }
      });
    } catch (error) {
      if (routeError) throw routeError.error;
      console.error("Request logging failed:", errorMessage(error));
      if (!called) await next();
    }
  };
}

function executionWaitUntil(c: Context<AppEnv>) {
  try {
    return c.executionCtx.waitUntil.bind(c.executionCtx);
  } catch {
    return undefined; // no execution context (unit tests)
  }
}

/** The request's record; a no-op where the logging middleware isn't registered (unit tests of a single route). */
export function requestLog(c: Context<AppEnv>): ForkableLogger {
  // A detached logger collects fields and never emits.
  return c.get("log") ?? (createLogger({}) as unknown as ForkableLogger);
}

/** The part of the request's record that deeper modules write to (see `requestLog`). */
export type RecordLog = Pick<ForkableLogger, "set" | "warn">;
