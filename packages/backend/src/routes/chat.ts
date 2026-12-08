import { Hono } from "hono";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import type { AppEnv } from "../types";
import { mapGatewayError } from "../ai/gateway";
import { evictAISettings } from "../ai/settings";
import { isEffort } from "../ai/types";
import { customModel, loadUserModels } from "../providers";
import { buildSystemPrompt } from "../prompts/system";

const chat = new Hono<AppEnv>();

chat.post("/chat", async (c) => {
  const {
    messages,
    model: requestedModel,
    effort: requestedEffort,
  } = (await c.req.json()) as {
    messages: UIMessage[];
    model?: string;
    effort?: unknown;
  };
  const userId = c.get("userId");

  // The same resolution /api/models uses, so the two can't disagree.
  const { settings, models: available, defaultModel } = await loadUserModels(c.env, userId);
  const modelId = requestedModel ?? defaultModel;
  if (!modelId) return c.json({ error: "no_models", setupUrl: c.env.AI_SETTINGS_URL ?? null }, 409);
  const config = available.find((m) => m.id === modelId) ?? customModel(settings, modelId);
  if (!config) return c.json({ error: `Unknown model: ${modelId}` }, 400);

  let effort = config.defaultEffort;
  // Absent, null or empty all mean "the model's default".
  if (requestedEffort !== undefined && requestedEffort !== null && requestedEffort !== "") {
    if (!isEffort(requestedEffort) || !config.efforts.includes(requestedEffort)) {
      return c.json({ error: `Unsupported effort: ${String(requestedEffort)} for ${modelId}` }, 400);
    }
    effort = requestedEffort;
  }

  const model = config.create();

  const result = streamText({
    model,
    system: buildSystemPrompt(),
    messages: await convertToModelMessages(messages),
    providerOptions: config.options(effort),
    // Fires when the client stops the reply or goes away
    // (`enable_request_signal`), so generation stops with it.
    abortSignal: c.req.raw.signal,
  });

  // Gateway failures become one safe message; the token never leaves the server.
  const onModelError = (error: unknown) => {
    const mapped = mapGatewayError(error, { token: settings.gateway?.token, settingsUrl: c.env.AI_SETTINGS_URL });
    if (mapped.kind === "auth") evictAISettings(userId);
    return mapped.message;
  };

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      sendReasoning: config.sendReasoning,
      onError: onModelError,
    }),
  });
});

export default chat;
