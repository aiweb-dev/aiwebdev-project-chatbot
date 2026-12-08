import { Hono } from "hono";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  wrapLanguageModel,
  type ToolSet,
  type UIMessage,
} from "ai";
import type { AppEnv } from "../types";
import { mapGatewayError } from "../ai/gateway";
import { evictAISettings } from "../ai/settings";
import { isEffort } from "../ai/types";
import { customModel, loadUserModels } from "../providers";
import { tools, createExecuteCodeTool, createFileBugReportTool, issueTrackerLoaded } from "../tools";
import { loadMcpTools } from "../mcp";
import type { McpElicitation, McpServerOutcome } from "../mcp/types";
import { loadSkill } from "../skills";
import { buildSystemPrompt, SYSTEM_PROMPT_VERSION } from "../prompts/system";
import { flushTelemetry } from "../telemetry";
import { errorMessage, requestLog } from "../logging";
import { createGuardrails } from "../guardrails";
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
  // A tool call the user has approved or declined runs at the start of this
  // request, which needs a model with tools. Picking one without (or the page
  // reloading onto one) would otherwise fail with a generic stream error.
  if (!supportsTools && awaitsToolRun(messages)) {
    return c.json(
      { error: `${config.name} can't use tools, so it can't continue this step. Pick a model that supports tools, then continue.` },
      400
    );
  }

  // Fires when the client stops the reply or goes away (`enable_request_signal`).
  // Generation stops with it.
  const abortSignal = c.req.raw.signal;

  // Bound once the UI stream exists; MCP tools only ask for confirmation
  // while that stream is being consumed (design §6).
  let showElicitation: (elicitation: McpElicitation) => void = () => {};

  let mcpTools: ToolSet = {};
  let closeMcp = async () => {};
  let mcpOutcomes: McpServerOutcome[] = [];
  if (supportsTools) {
    try {
      ({ tools: mcpTools, close: closeMcp, outcomes: mcpOutcomes } = await loadMcpTools(c.env, {
        userId,
        // Not the request host: wrangler dev rewrites it to the route's domain.
        local: c.env.ENVIRONMENT === "development",
      }, {
        onElicitation: (elicitation) => showElicitation(elicitation),
      }));
    } catch (error) {
      log.warn("MCP tool loading failed, using local tools only", { mcp: { error: errorMessage(error) } });
    }
    log.set({
      mcp: {
        loaded: mcpOutcomes.filter((o) => o.status === "loaded").map((o) => o.name),
        skipped: mcpOutcomes.flatMap((o) => (o.status === "skipped" ? [{ name: o.name, reason: o.reason, ...(o.error && { error: o.error }) }] : [])),
        skippedTools: mcpOutcomes.flatMap((o) =>
          o.status === "loaded" ? (o.skippedTools ?? []).map((t) => ({ server: o.name, ...t })) : []
        ),
      },
    });
  }

  // MCP sessions and the trace are closed once, whether the answer ends or is aborted.
  let cleanedUp: Promise<unknown> | undefined;
  const cleanup = () => (cleanedUp ??= Promise.all([closeMcp(), flushTelemetry()]));

  // Stopped while the tools were loading: nothing reached the model.
  if (abortSignal.aborted) {
    c.executionCtx.waitUntil(cleanup());
    return new Response(null, { status: 499 });
  }

  const baseModel = config.create();
  // Each call gets its own guardrail instance: the middleware tracks which
  // messages it has already checked.
  const guarded = () => {
    const guardrails = createGuardrails(c.env, settings.gateway, log);
    return guardrails
      ? wrapLanguageModel({
          model: baseModel as Parameters<typeof wrapLanguageModel>[0]["model"],
          middleware: guardrails,
        })
      : baseModel;
  };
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
    model: guarded(),
    system: buildSystemPrompt(),
    messages: modelMessages,
    providerOptions: config.options(effort),
    abortSignal,
    ...(supportsTools && {
      tools: {
        ...tools,
        ...mcpTools,
        loadSkill,
        executeCode: createExecuteCodeTool(c.env),
        // Only when the tracker's tools loaded: without them the run fails at dedupe.
        ...(issueTrackerLoaded(mcpTools) && {
          fileBugReport: createFileBugReportTool(c.env, { userId, chatId, model: modelId, effort }),
        }),
      },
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
      showElicitation = (elicitation) =>
        writer.write({ type: "data-mcp-elicitation", id: elicitation.toolCallId, data: elicitation });
      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          sendReasoning: config.sendReasoning,
          onError: onModelError,
          sendFinish: false,
          // Continuing after a confirmation must reuse the paused assistant
          // message's id, or the client renders the answer as a second message.
          originalMessages: messages,
        })
      );

      // Once the answer is complete, add follow-ups (and a title on the first
      // exchange) to the same assistant message, then finish it.
      // Includes the result of a call approved before this request, which runs
      // ahead of the first step (`response.messages` covers the last step only).
      // Stopped mid-answer: this rejects, and there's nothing to add (a
      // partial reply gets no follow-ups, design D4).
      let answer: Awaited<typeof result.responseMessages>;
      try {
        answer = await result.responseMessages;
      } catch (error) {
        if (abortSignal.aborted) return;
        throw error;
      }
      if (abortSignal.aborted) return;
      // Paused for a confirmation: the answer isn't finished, so no follow-ups
      // (a chip sent now would orphan the pending tool call).
      const awaitingApproval = answer.some(
        (m) => typeof m.content !== "string" && m.content.some((p) => p.type === "tool-approval-request")
      );
      if (awaitingApproval) {
        writer.write({ type: "finish" });
        return;
      }
      const withTitle = isFirstExchange(messages);
      const followups = await generateFollowups({
        model: guarded(),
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

/** The last message is an assistant message with a tool call the user has answered (approved or declined), still to run. */
function awaitsToolRun(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.parts.some((part) => "state" in part && part.state === "approval-responded")
  );
}

export default chat;
