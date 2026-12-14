import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";

vi.mock("cloudflare:workers", () => ({ WorkflowEntrypoint: class {} }));
vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class extends Error {} }));

const userMeta = vi.hoisted(() => ({ public: {} as object, private: {} as object }));
vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({
    users: { getUser: async () => ({ publicMetadata: userMeta.public, privateMetadata: userMeta.private }) },
  }),
}));
const saved = vi.hoisted(() => [] as unknown[]);
const saveCalls = vi.hoisted(() => [] as { messages: { role: string; parts: { type: string; text?: string }[] }[]; seq: number }[]);
vi.mock("../chats/store", () => ({
  claimChat: async () => ({ owned: true, titled: true, seq: 7 }),
  saveChat: async (_db: unknown, _id: string, call: { messages: never[]; seq: number }) => {
    saved.push(JSON.stringify(call.messages));
    saveCalls.push(call);
    return true;
  },
  fallbackTitle: () => "fallback",
  loadChat: async () => null,
  listChats: async () => [],
}));
// `mcpLoad.gate`, when set, holds tool loading open (to abort while it runs).
const mcpLoad = vi.hoisted(() => ({ gate: null as Promise<void> | null, closed: 0 }));
vi.mock("../mcp", () => ({
  loadMcpTools: async () => {
    await mcpLoad.gate;
    return { tools: {}, close: async () => void mcpLoad.closed++ };
  },
}));
const makeTool = vi.hoisted(() => async () => {
  const { tool } = await import("ai");
  const { z } = await import("zod");
  return tool({ description: "stub", inputSchema: z.object({}), execute: async () => "ok" });
});
vi.mock("../tools", async () => {
  const dummy = await makeTool();
  return {
    tools: {},
    createExecuteCodeTool: () => dummy,
    createFileBugReportTool: () => dummy,
    createConnectIssueTrackerTool: () => dummy,
    CONNECT_ISSUE_TRACKER: "connectIssueTracker",
    issueTrackerLoaded: () => false,
  };
});
vi.mock("../skills", async () => ({ loadSkill: await makeTool(), buildSkillsPrompt: () => "" }));
vi.mock("../oauth/tokens", () => ({ isConnected: async () => true }));

const { default: chatRoutes } = await import("./chat");
const { default: modelsRoutes } = await import("./models");
const { clearAISettingsCache } = await import("../ai/settings");
const { clearOllamaCache } = await import("../ai/ollama");

const TOKEN = "gw-super-secret-token-value";
const gateway = { accountId: "a".repeat(32), gatewayId: "chat", token: TOKEN };
const env = {
  ENVIRONMENT: "production",
  CLERK_SECRET_KEY: "sk",
  CLERK_PUBLISHABLE_KEY: "pk",
  AI_SETTINGS_URL: "https://ai-web.dev",
  DB: {},
} as unknown as AppEnv["Bindings"];

const app = new Hono<AppEnv>();
app.use("*", async (c, next) => {
  c.set("userId", "user_1");
  await next();
});
app.route("/api", chatRoutes);
app.route("/api", modelsRoutes);
const executionCtx = { waitUntil: () => {}, passThroughException: () => {} } as unknown as ExecutionContext;

const post = (body: object, signal?: AbortSignal) =>
  app.request("/api/chat", { method: "POST", body: JSON.stringify(body), signal }, env, executionCtx);
const userMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] };

beforeEach(() => {
  clearAISettingsCache();
  clearOllamaCache();
  userMeta.public = {};
  userMeta.private = {};
  saved.length = 0;
  saveCalls.length = 0;
  mcpLoad.gate = null;
  mcpLoad.closed = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("GET /api/models", () => {
  it("lists the catalog for a connected user, without the token", async () => {
    userMeta.private = { aiGateway: gateway };
    const res = await app.request("/api/models", {}, env);
    const body = (await res.json()) as { models: { id: string }[]; defaultModel: string; gatewayConnected: boolean };
    expect(body.gatewayConnected).toBe(true);
    expect(body.defaultModel).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(body.models.map((m) => m.id)).toContain("openai/gpt-6-luna");
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it("lists only Ollama models for an Ollama-only user", async () => {
    userMeta.public = { aiProvider: "ollama", ollamaHost: "https://tunnel.example", ollamaModel: "qwen3:8b" };
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(JSON.stringify(String(url).endsWith("/api/tags") ? { models: [{ name: "qwen3:8b" }] } : { capabilities: ["tools"] }))
    );
    const body = (await (await app.request("/api/models", {}, env)).json()) as {
      models: { id: string; source: string }[];
      defaultModel: string;
      gatewayConnected: boolean;
    };
    expect(body.models).toEqual([expect.objectContaining({ id: "ollama/qwen3:8b", source: "ollama" })]);
    expect(body.defaultModel).toBe("ollama/qwen3:8b");
    expect(body.gatewayConnected).toBe(false);
  });

  it("returns an empty list and the setup URL when nothing is configured", async () => {
    expect(await (await app.request("/api/models", {}, env)).json()).toEqual({
      models: [],
      defaultModel: null,
      gatewayConnected: false,
      setupUrl: "https://ai-web.dev",
    });
  });
});

describe("POST /api/chat model and effort checks", () => {
  it("409 no_models when the user has no model and names none", async () => {
    const res = await post({ messages: [userMessage] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "no_models", setupUrl: "https://ai-web.dev" });
  });

  it("400 for an unknown model, including a gateway model without a gateway", async () => {
    const res = await post({ messages: [userMessage], model: "openai/gpt-6-luna" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Unknown model: openai/gpt-6-luna" });
  });

  it("400 when a model without tools would have to run an answered tool call", async () => {
    userMeta.public = { aiProvider: "ollama", ollamaHost: "https://tunnel.example", ollamaModel: "tiny:1b" };
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(JSON.stringify(String(url).endsWith("/api/tags") ? { models: [{ name: "tiny:1b" }] } : { capabilities: ["completion"] }))
    );
    const answered = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "tool-connectIssueTracker", toolCallId: "tc1", state: "approval-responded", input: {}, approval: { id: "ap1", approved: true } },
      ],
    };
    const res = await post({ messages: [userMessage, answered], model: "ollama/tiny:1b" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/can't use tools.*Pick a model that supports tools/);
  });

  it("treats an empty effort as the model's default", async () => {
    userMeta.private = { aiGateway: gateway };
    const res = await post({ messages: [userMessage], model: "@cf/google/gemma-4-26b-a4b-it", effort: "" });
    expect(res.status).not.toBe(400);
  });

  it("400 for an effort the model doesn't offer", async () => {
    userMeta.private = { aiGateway: gateway };
    const res = await post({ messages: [userMessage], model: "@cf/google/gemma-4-26b-a4b-it", effort: "high" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Unsupported effort: high for @cf/google/gemma-4-26b-a4b-it" });
  });
});

function sse(...chunks: object[]) {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

describe("a chat through a mocked gateway", () => {
  it("never exposes the gateway token in the stream, saved messages or request URLs", async () => {
    userMeta.private = { aiGateway: gateway };
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      expect(new Headers(init?.headers).get("cf-aig-authorization")).toBe(`Bearer ${TOKEN}`);
      const id = "c1";
      return sse(
        { id, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "Hello!" } }] },
        { id, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }
      );
    });

    const res = await post({ id: "chat-1", messages: [userMessage] });
    expect(res.status).toBe(200);
    const text = await res.text();

    expect(text).toContain("Hello!");
    expect(text).not.toContain(TOKEN);
    expect(saved.join("")).not.toContain(TOKEN);
    expect(urls.every((u) => u.startsWith(`https://gateway.ai.cloudflare.com/v1/${gateway.accountId}/chat/workers-ai/v1/`))).toBe(true);
    expect(urls.some((u) => u.includes(TOKEN))).toBe(false);
  });

  it("turns a gateway auth failure into a reconnect message without the token", async () => {
    userMeta.private = { aiGateway: gateway };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: `bad token ${TOKEN}` }), { status: 401 }));
    const res = await post({ id: "chat-2", messages: [userMessage] });
    const text = await res.text();
    expect(text).toContain("Reconnect it in your AI settings");
    expect(text).not.toContain(TOKEN);
  });
});

/** A gateway stream that sends `chunks`, then stays open until the request is aborted. */
function hangingSse(init: RequestInit | undefined, ...chunks: object[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(c)}\n\n`));
      init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** Reads the response until `text` shows up (or the stream ends). */
async function readUntil(res: Response, text: string) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes(text)) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value);
  }
  return seen;
}

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 2000 });

describe("stopping a reply (design D4)", () => {
  it("aborts generation and saves the partial reply, without follow-ups", async () => {
    userMeta.private = { aiGateway: gateway };
    const gatewaySignals: AbortSignal[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      if (init?.signal) gatewaySignals.push(init.signal);
      return hangingSse(init, {
        id: "c1",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { role: "assistant", content: "Partial answer" } }],
      });
    });
    const stop = new AbortController();
    const res = await post({ id: "chat-stop", messages: [userMessage] }, stop.signal);
    expect(await readUntil(res, "Partial answer")).toContain("Partial answer");

    stop.abort();
    await until(() => saveCalls.length === 1);

    const [{ messages, seq }] = saveCalls;
    expect(seq).toBe(7);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const reply = messages[1].parts;
    expect(reply.filter((p) => p.type === "text").map((p) => p.text).join("")).toBe("Partial answer");
    expect(reply.some((p) => p.type === "data-followups")).toBe(false);
    // The gateway call was cancelled, and MCP sessions were closed.
    expect(gatewaySignals[0]?.aborted).toBe(true);
    await until(() => mcpLoad.closed === 1);
  });

  it("saves only the user's message when stopped before any output", async () => {
    userMeta.private = { aiGateway: gateway };
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => hangingSse(init));
    const stop = new AbortController();
    const res = await post({ id: "chat-stop-early", messages: [userMessage] }, stop.signal);
    const reader = res.body!.getReader();
    void reader.read(); // the stream has started; nothing visible has arrived
    stop.abort();
    await until(() => saveCalls.length === 1);
    expect(saveCalls[0].messages.map((m) => m.role)).toEqual(["user"]);
    await until(() => mcpLoad.closed === 1);
  });

  it("stops before the model when the client leaves while tools load", async () => {
    userMeta.private = { aiGateway: gateway };
    const gatewayCalls: unknown[] = [];
    vi.stubGlobal("fetch", async (url: unknown) => {
      gatewayCalls.push(url);
      return new Response(null, { status: 500 });
    });
    let release!: () => void;
    mcpLoad.gate = new Promise<void>((resolve) => (release = resolve));
    const stop = new AbortController();
    const pending = post({ id: "chat-stop-loading", messages: [userMessage] }, stop.signal);
    stop.abort();
    release();
    const res = await pending;
    expect(res.status).toBe(499);
    expect(gatewayCalls).toEqual([]);
    expect(saveCalls.map((c) => c.messages.map((m) => m.role))).toEqual([["user"]]);
    await until(() => mcpLoad.closed === 1);
  });

  it("closes a tool call cut off mid-way as stopped, so the next turn isn't refused", async () => {
    userMeta.private = { aiGateway: gateway };
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) =>
      hangingSse(
        init,
        { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "Running it." } }] },
        {
          id: "c1",
          object: "chat.completion.chunk",
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "executeCode", arguments: '{"co' } }] },
            },
          ],
        }
      )
    );
    const stop = new AbortController();
    const res = await post({ id: "chat-stop-tool", messages: [userMessage] }, stop.signal);
    await readUntil(res, "tool-input-start");
    stop.abort();
    await until(() => saveCalls.length === 1);
    const tool = saveCalls[0].messages[1].parts.find((p) => p.type === "tool-executeCode") as
      | { state: string; errorText?: string }
      | undefined;
    expect(tool).toMatchObject({ state: "output-error", errorText: "Stopped by the user." });
  });

  it("passes the request's number to the save of a finished answer", async () => {
    userMeta.private = { aiGateway: gateway };
    vi.stubGlobal("fetch", async () =>
      sse(
        { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "Done." } }] },
        { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }
      )
    );
    await (await post({ id: "chat-done", messages: [userMessage] })).text();
    await until(() => saveCalls.length === 1);
    expect(saveCalls[0].seq).toBe(7);
  });
});
