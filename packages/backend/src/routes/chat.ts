import { Hono } from "hono";
import {
  consumeStream,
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
import {
  tools,
  createExecuteCodeTool,
  createFileBugReportTool,
  createConnectIssueTrackerTool,
  CONNECT_ISSUE_TRACKER,
  issueTrackerLoaded,
} from "../tools";
import { loadMcpTools } from "../mcp";
import { issueTrackerAuth } from "../mcp/config";
import { isConnected } from "../oauth/tokens";
import type { McpElicitation, McpServerOutcome } from "../mcp/types";
import { loadSkill } from "../skills";
import { buildSystemPrompt, SYSTEM_PROMPT_VERSION } from "../prompts/system";
import { flushTelemetry } from "../telemetry";
import { errorMessage, requestLog } from "../logging";
import { createGuardrails } from "../guardrails";
import { generateFollowups, wantsTitle } from "../structured/followups";
import { claimChat, fallbackTitle, saveChat } from "../chats/store";
import { addUsage, messageUsage, type MessageUsage, type ModelCall } from "../usage";

const chat = new Hono<AppEnv>();

/** Assistant message metadata (the frontend's cost meter reads it). */
export type ChatMetadata = { usage: MessageUsage };

/** Seconds AI Gateway may serve a repeated request from its cache (design §10). */
const GATEWAY_CACHE_TTL = "3600";

chat.post("/chat", async (c) => {
  const {
    messages,
    model: requestedModel,
    effort: requestedEffort,
    id: rawChatId,
  } = (await c.req.json()) as {
    messages: UIMessage<ChatMetadata>[];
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

  // Requests with a chat id are saved to it (design §8); ones without (evals,
  // smoke tests) aren't. Ownership is checked before any
  // tool or model is touched.
  const owner = userId;
  const saveTo = chatId;
  let chatTitled: boolean | undefined;
  // This request's number for the chat: only the newest request's save counts.
  let saveSeq = 0;
  if (saveTo) {
    const claim = await claimChat(c.env.DB, saveTo, owner);
    if (!claim.owned) return c.json({ error: "Chat not found" }, 404);
    chatTitled = claim.titled;
    saveSeq = claim.seq;
  }
  // Fires when the client stops the reply or goes away (`enable_request_signal`).
  // Generation stops with it, and the reply is saved as far as it got.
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
        log,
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

  // With per-user OAuth, a user who hasn't connected the issue tracker (or
  // whose refresh token just stopped working) can be asked to connect in the
  // chat (design D1).
  const oauthTracker = supportsTools && issueTrackerAuth(c.env) === "oauth";
  const needsTrackerConnect = oauthTracker && !(await isConnected(c.env.DB, owner));
  // Connected, but the tracker's tools didn't load on this request (it's down
  // or misconfigured): the prompt says so instead of offering a bug report.
  const issueTrackerDown = supportsTools && !needsTrackerConnect && !issueTrackerLoaded(mcpTools);

  const allTools: ToolSet = {
    ...tools,
    ...mcpTools,
    loadSkill,
    executeCode: createExecuteCodeTool(c.env),
    // Its workflow files with the user's issue-tracker credential.
    ...(!needsTrackerConnect &&
      issueTrackerLoaded(mcpTools) && { fileBugReport: createFileBugReportTool(c.env, { userId, chatId, model: modelId, effort }) }),
    // Registered whenever OAuth is on, so an approved call can still run once
    // the user has connected; offered to the model only while they haven't.
    ...(oauthTracker && { [CONNECT_ISSUE_TRACKER]: createConnectIssueTrackerTool(c.env, owner) }),
  };
  const activeTools = needsTrackerConnect
    ? undefined
    : Object.keys(allTools).filter((name) => name !== CONNECT_ISSUE_TRACKER);

  // MCP sessions and the trace are closed once, whether the answer ends or is aborted.
  let cleanedUp: Promise<unknown> | undefined;
  const cleanup = () => (cleanedUp ??= Promise.all([closeMcp(), flushTelemetry()]));

  // Stopped while the tools were loading: nothing reached the model, so the
  // conversation is saved as the user left it.
  if (abortSignal.aborted) {
    c.executionCtx.waitUntil(cleanup());
    if (saveTo) await saveChat(c.env.DB, saveTo, { messages, title: fallbackTitle(messages), seq: saveSeq });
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
  // Repeats of an identical request (same conversation, prompt and tools) are
  // answered from the gateway's cache.
  const headers = config.source === "gateway" ? { "cf-aig-cache-ttl": GATEWAY_CACHE_TTL } : undefined;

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
    system: buildSystemPrompt({
      issueTrackerNotConnected: needsTrackerConnect,
      issueTrackerUnreachable: issueTrackerDown,
    }),
    messages: modelMessages,
    providerOptions: config.options(effort),
    headers,
    abortSignal,
    ...(supportsTools && {
      tools: allTools,
      ...(activeTools && { activeTools }),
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

  // Usage of this request, added to the message's metadata.
  let requestUsage: MessageUsage | undefined;

  // Gateway failures become one safe message; the token never leaves the server.
  const onModelError = (error: unknown) => {
    const mapped = mapGatewayError(error, { token: settings.gateway?.token, settingsUrl: c.env.AI_SETTINGS_URL });
    if (mapped.kind === "auth") evictAISettings(userId);
    return mapped.message;
  };

  const saveReply = async ({
    messages: endMessages,
    responseMessage,
    isAborted,
  }: {
    messages: UIMessage<ChatMetadata>[];
    responseMessage: UIMessage<ChatMetadata>;
    isAborted: boolean;
  }) => {
    if (!saveTo) return;
    // Stopped before the model showed anything: the reply is just a shell
    // (step and data parts), so the conversation ends at the user's message.
    // Stopped mid tool call: the call never got a result, and a call without
    // one makes the provider refuse the next turn, so it's closed as stopped.
    const conversation = !isAborted
      ? endMessages
      : hasVisibleOutput(responseMessage)
        ? endMessages.map((m) => (m.id === responseMessage.id ? closeUnfinishedToolCalls(m) : m))
        : endMessages.filter((m) => m.id !== responseMessage.id);
    const followups = responseMessage.parts.find((p) => p.type === "data-followups") as
      | { data: { title?: string } }
      | undefined;
    try {
      const written = await saveChat(c.env.DB, saveTo, {
        messages: conversation,
        title: followups?.data.title ?? fallbackTitle(conversation),
        seq: saveSeq,
      });
      // false: a newer request for the chat saved first, so this one wrote nothing.
      log.set({ chat: { saved: written ? true : "superseded", ...(isAborted && { aborted: true }) } });
    } catch (error) {
      log.error(error instanceof Error ? error : new Error(errorMessage(error)), {
        chat: { saved: false, saveError: errorMessage(error) },
      });
    }
  };

  const stream = createUIMessageStream<UIMessage<ChatMetadata>>({
    // With the original messages, onEnd gets the whole conversation, follow-ups
    // and metadata included, under the message id the client keeps.
    originalMessages: messages,
    onError: onModelError,
    onEnd: async (end) => {
      try {
        await saveReply(end);
      } finally {
        // The follow-up call ends after the answer's flush, so export again
        // once the message is done (after the save, so a slow export can't delay it).
        c.executionCtx.waitUntil(flushTelemetry());
      }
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
      // Stopped mid-answer: these reject, and there's nothing to add. The
      // partial reply has no usage (the cut-off step never reports it; the
      // gateway logs still do) and gets no follow-ups (design D4).
      let answer: Awaited<typeof result.responseMessages>;
      let calls: ModelCall[];
      try {
        answer = await result.responseMessages;
        calls = (await result.steps).map((step) => ({ usage: step.usage, headers: step.response.headers }));
      } catch (error) {
        if (abortSignal.aborted) return;
        throw error;
      }
      if (abortSignal.aborted) return;
      // Usage covers every model call behind the message, so it matches the
      // gateway's logs. A continuation after a confirmation adds to the
      // paused half's usage rather than replacing it.
      const sendUsage = () => {
        requestUsage = messageUsage(calls, config.price);
        const previous = messages.at(-1)?.role === "assistant" ? messages.at(-1)?.metadata?.usage : undefined;
        const usage = previous ? addUsage(previous, requestUsage) : requestUsage;
        // The record carries exactly what the saved message does, plus how many
        // calls were behind this request and how many the gateway served from cache.
        log.set({
          usage: {
            ...usage,
            calls: calls.length,
            gatewayCacheHits: calls.filter((call) => call.headers?.["cf-aig-cache-status"] === "HIT").length,
          },
        });
        writer.write({ type: "message-metadata", messageMetadata: { usage } });
      };
      // Paused for a confirmation: the answer isn't finished, so no follow-ups
      // (a chip sent now would orphan the pending tool call).
      const awaitingApproval = answer.some(
        (m) => typeof m.content !== "string" && m.content.some((p) => p.type === "tool-approval-request")
      );
      if (awaitingApproval) {
        sendUsage();
        writer.write({ type: "finish" });
        return;
      }
      const withTitle = wantsTitle(messages, chatTitled);
      const followups = await generateFollowups({
        model: guarded(),
        messages: [...modelMessages, ...answer],
        withTitle,
        headers,
        abortSignal,
        runtimeContext,
        telemetry,
        onCall: (call) => calls.push(call),
        onError: (error) => log.warn("Follow-up generation failed", { followups: { error: errorMessage(error) } }),
      });
      if (abortSignal.aborted) return;
      if (followups) writer.write({ type: "data-followups", data: followups });
      sendUsage();
      writer.write({ type: "finish" });
    },
  });

  return createUIMessageStreamResponse({
    stream,
    // Keep consuming the stream after the client goes away, so onEnd still
    // runs and saves the reply. The request signal has already aborted
    // generation by then, so what's saved is the reply as far as it got.
    consumeSseStream: ({ stream }) => c.executionCtx.waitUntil(consumeStream({ stream })),
  });
});

/** The last message is an assistant message with a tool call the user has answered (approved or declined), still to run. */
/** Whether a reply holds anything the user saw: text, reasoning or a tool call. */
function hasVisibleOutput(message: UIMessage): boolean {
  return message.parts.some(
    (part) =>
      (part.type === "text" && part.text.length > 0) ||
      part.type === "reasoning" ||
      part.type.startsWith("tool-") ||
      part.type === "dynamic-tool"
  );
}

export const STOPPED_TOOL_ERROR = "Stopped by the user.";

/** Ends tool calls that were still waiting for input or output as stopped (frontend `lib/stop.ts` does the same). */
export function closeUnfinishedToolCalls<M extends UIMessage>(message: M): M {
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (!(part.type.startsWith("tool-") || part.type === "dynamic-tool")) return part;
      const tool = part as { state: string; input?: unknown };
      if (tool.state !== "input-streaming" && tool.state !== "input-available") return part;
      return { ...part, state: "output-error", input: tool.input ?? {}, errorText: STOPPED_TOOL_ERROR };
    }),
  };
}

function awaitsToolRun(messages: UIMessage[]): boolean {
  const last = messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.parts.some((part) => "state" in part && part.state === "approval-responded")
  );
}

export default chat;
