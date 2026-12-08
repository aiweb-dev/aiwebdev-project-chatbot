import { createClerkClient } from "@clerk/backend";
import { z } from "zod";
import type { AppEnv } from "../types";

/**
 * A user's AI settings as the course website stores them in Clerk: the gateway
 * connection in private metadata, preferences in public metadata. The chatbot
 * only reads them. Field rules are copied from the website's validation.
 */
export type Gateway = { accountId: string; gatewayId: string; token: string };

export type AISettings = {
  gateway: Gateway | null;
  provider: "gateway" | "ollama" | null;
  /** The user's saved gateway model, e.g. `anthropic/claude-sonnet-5` */
  model: string | null;
  ollamaHost: string | null;
  ollamaModel: string | null;
};

export const modelName = z
  .string()
  .regex(/^[A-Za-z0-9._:/@-]{1,100}$/)
  .refine((v) => !v.split("/").includes(".."));
const ollamaModelName = modelName.refine((v) => !v.includes("@"));
const ollamaHost = z
  .string()
  .max(200)
  .refine((v) => {
    try {
      const url = new URL(v);
      return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
    } catch {
      return false;
    }
  });

const gatewaySchema = z.object({
  accountId: z.string().regex(/^[0-9a-f]{32}$/),
  gatewayId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .default("default"),
  token: z.string().regex(/^[\x21-\x7e]{1,200}$/),
});

/** A malformed value counts as "not set", never as an error. */
const optional = <T extends z.ZodType>(schema: T) => (value: unknown): z.infer<T> | null => {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

export function parseAISettings(publicMetadata: unknown, privateMetadata: unknown): AISettings {
  const pub = (publicMetadata ?? {}) as Record<string, unknown>;
  const priv = (privateMetadata ?? {}) as Record<string, unknown>;
  const gateway = optional(gatewaySchema)(priv.aiGateway);
  const provider = pub.aiProvider === "gateway" || pub.aiProvider === "ollama" ? pub.aiProvider : null;
  return {
    gateway: gateway && { accountId: gateway.accountId, gatewayId: gateway.gatewayId, token: gateway.token },
    provider,
    model: optional(modelName)(pub.aiModel),
    ollamaHost: optional(ollamaHost)(pub.ollamaHost),
    ollamaModel: optional(ollamaModelName)(pub.ollamaModel),
  };
}

/**
 * Development only: a learner with their own Clerk app has no website-written
 * metadata, so the gateway (and optionally a model) can come from `.dev.vars`.
 * Metadata that exists always wins, and nothing here applies when deployed.
 */
export function withDevFallback(settings: AISettings, env: AppEnv["Bindings"]): AISettings {
  if (env.ENVIRONMENT !== "development") return settings;
  const fromEnv = optional(gatewaySchema)({
    accountId: env.AI_GATEWAY_ACCOUNT_ID,
    gatewayId: env.AI_GATEWAY_ID ?? undefined,
    token: env.AI_GATEWAY_TOKEN,
  });
  const model = settings.model ?? optional(modelName)(env.AI_MODEL);
  return {
    ...settings,
    gateway: settings.gateway ?? (fromEnv && { accountId: fromEnv.accountId, gatewayId: fromEnv.gatewayId, token: fromEnv.token }),
    model,
  };
}

type UserMetadata = { publicMetadata: unknown; privateMetadata: unknown };
export type FetchUser = (env: AppEnv["Bindings"], userId: string) => Promise<UserMetadata>;

const fetchClerkUser: FetchUser = (env, userId) =>
  createClerkClient({ secretKey: env.CLERK_SECRET_KEY, publishableKey: env.CLERK_PUBLISHABLE_KEY }).users.getUser(userId);

/** Long enough to spare Clerk's rate limit, short enough that a rotated token is picked up in a minute. */
export const SETTINGS_TTL_MS = 60_000;

const cache = new Map<string, { settings: AISettings; expires: number }>();

export function evictAISettings(userId: string): void {
  cache.delete(userId);
}

export function clearAISettingsCache(): void {
  cache.clear();
}

export async function resolveAISettings(
  env: AppEnv["Bindings"],
  userId: string,
  { fetchUser = fetchClerkUser, now = Date.now }: { fetchUser?: FetchUser; now?: () => number } = {}
): Promise<AISettings> {
  const hit = cache.get(userId);
  if (hit && hit.expires > now()) return hit.settings;
  const user = await fetchUser(env, userId);
  const settings = withDevFallback(parseAISettings(user.publicMetadata, user.privateMetadata), env);
  cache.set(userId, { settings, expires: now() + SETTINGS_TTL_MS });
  return settings;
}
