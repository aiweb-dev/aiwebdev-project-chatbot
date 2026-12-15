import { Hono } from "hono";
import type { AppEnv } from "../types";
import { loadUserModels } from "../providers";
import { requestLog } from "../logging";

const models = new Hono<AppEnv>();

/** Models the signed-in user can chat with, from the same code the chat route uses. The token is never included. */
models.get("/models", async (c) => {
  const { settings, models: available, defaultModel } = await loadUserModels(c.env, c.get("userId"), requestLog(c));
  return c.json({
    models: available.map((m) => ({
      id: m.id,
      name: m.name,
      provider: m.provider,
      source: m.source,
      supportsTools: m.supportsTools,
      efforts: m.efforts,
      defaultEffort: m.defaultEffort ?? null,
      details: m.details ?? null,
    })),
    defaultModel,
    gatewayConnected: settings.gateway !== null,
    setupUrl: c.env.AI_SETTINGS_URL ?? null,
  });
});

export default models;
