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
vi.mock("../chats/store", () => ({
  claimChat: async () => ({ owned: true, titled: true }),
  saveChat: async (_db: unknown, _id: string, { messages }: { messages: unknown }) => void saved.push(JSON.stringify(messages)),
  loadChat: async () => null,
  listChats: async () => [],
}));
vi.mock("../mcp", () => ({ loadMcpTools: async () => ({ tools: {}, close: async () => {} }) }));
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

const post = (body: object) =>
  app.request("/api/chat", { method: "POST", body: JSON.stringify(body) }, env, executionCtx);
const userMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] };

beforeEach(() => {
  clearAISettingsCache();
  clearOllamaCache();
  userMeta.public = {};
  userMeta.private = {};
  saved.length = 0;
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
