import { Hono } from "hono";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import type { AppEnv } from "../types";
import { mapGatewayError } from "../ai/gateway";
import { evictAISettings } from "../ai/settings";
import { isEffort } from "../ai/types";
import { customModel, loadUserModels } from "../providers";
import { tools } from "../tools";
import { buildSystemPrompt, SYSTEM_PROMPT_VERSION } from "../prompts/system";
import { flushTelemetry } from "../telemetry";
import { errorMessage, requestLog } from "../logging";
import { generateFollowups, isFirstExchange } from "../structured/followups";

const chat = new Hono<AppEnv>();

chat.post("/chat", async (c) => {
  const {
    messages,
    model: requestedModel,
    effort: requestedEffort,
    id: rawChatId,
  } = (await c.req.json()) as {
    messages: UIMessage[];
    model?: string;
    effort?: unknown;
    id?: unknown;
  };
  const userId = c.get("userId");
  const log = requestLog(c);

  // The same resolution /api/models uses, so the two can't disagree.
  const { settings, models: available, defaultModel } = await loadUserModels(c.env, userId, log);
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
  const chatId = typeof rawChatId === "string" && rawChatId.length <= 200 ? rawChatId : undefined;
  log.set({ chat: { ...(chatId && { id: chatId }), model: modelId, ...(effort && { effort }) } });
  const supportsTools = config.supportsTools;

  // Fires when the client stops the reply or goes away (`enable_request_signal`).
  // Generation stops with it.
  const abortSignal = c.req.raw.signal;

  // The trace is flushed once, whether the answer ends or is aborted.
  let cleanedUp: Promise<unknown> | undefined;
  const cleanup = () => (cleanedUp ??= flushTelemetry());

  const model = config.create();
  const modelMessages = await convertToModelMessages(messages);

  // One telemetry context for every model call behind this message, so the
  // follow-up call lands in the same Langfuse session as the answer.
  const runtimeContext = {
    promptVersion: SYSTEM_PROMPT_VERSION,
    ...(chatId && { sessionId: chatId }),
    userId,
    model: modelId,
    ...(effort && { effort }),
  };
  const telemetry = {
    functionId: config.telemetryId,
    includeRuntimeContext: { sessionId: true, userId: true, promptVersion: true, model: true, effort: true },
  };

  const result = streamText({
    model,
    system: buildSystemPrompt(),
    messages: modelMessages,
    providerOptions: config.options(effort),
    abortSignal,
    ...(supportsTools && {
      tools,
      stopWhen: isStepCount(5),
    }),
    runtimeContext,
    telemetry,
    onEnd() {
      c.executionCtx.waitUntil(cleanup());
    },
    onAbort() {
      c.executionCtx.waitUntil(cleanup());
    },
  });

  // Gateway failures become one safe message; the token never leaves the server.
  const onModelError = (error: unknown) => {
    const mapped = mapGatewayError(error, { token: settings.gateway?.token, settingsUrl: c.env.AI_SETTINGS_URL });
    if (mapped.kind === "auth") evictAISettings(userId);
    return mapped.message;
  };

  const stream = createUIMessageStream({
    onError: onModelError,
    // The follow-up call ends after the answer's flush, so export again once
    // the message is done.
    onEnd: () => {
      c.executionCtx.waitUntil(flushTelemetry());
    },
    execute: async ({ writer }) => {
      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          sendReasoning: config.sendReasoning,
          onError: onModelError,
          sendFinish: false,
        })
      );

      // Once the answer is complete, add follow-ups (and a title on the first
      // exchange) to the same assistant message, then finish it.
      // Stopped mid-answer: this rejects, and there's nothing to add (a
      // partial reply gets no follow-ups, design D4).
      let answer: Awaited<typeof result.response>["messages"];
      try {
        ({ messages: answer } = await result.response);
      } catch (error) {
        if (abortSignal.aborted) return;
        throw error;
      }
      if (abortSignal.aborted) return;
      const withTitle = isFirstExchange(messages);
      const followups = await generateFollowups({
        model,
        messages: [...modelMessages, ...answer],
        withTitle,
        abortSignal,
        runtimeContext,
        telemetry,
        onError: (error) => log.warn("Follow-up generation failed", { followups: { error: errorMessage(error) } }),
      });
      if (abortSignal.aborted) return;
      if (followups) writer.write({ type: "data-followups", data: followups });
      writer.write({ type: "finish" });
    },
  });

  return createUIMessageStreamResponse({ stream });
});

export default chat;
