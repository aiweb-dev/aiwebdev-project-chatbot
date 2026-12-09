import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";

/** The in-chat connect request (design D1), through a mocked gateway. */

vi.mock("cloudflare:workers", () => ({ WorkflowEntrypoint: class {} }));
vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class extends Error {} }));
vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({
    users: {
      getUser: async () => ({
        publicMetadata: {},
        privateMetadata: { aiGateway: { accountId: "a".repeat(32), gatewayId: "chat", token: "gw-token" } },
      }),
    },
  }),
}));
vi.mock("../chats/store", () => ({ claimChat: async () => ({ owned: true, titled: true }), saveChat: async () => {} }));
vi.mock("../skills", async () => {
  const { tool } = await import("ai");
  const { z } = await import("zod");
  return { loadSkill: tool({ description: "stub", inputSchema: z.object({}), execute: async () => "" }), buildSkillsPrompt: () => "" };
});

// The real connect tool; the sandbox-backed tools are stubbed (vitest can't load the sandbox SDK).
vi.mock("../tools", async () => {
  const { tool } = await import("ai");
  const { z } = await import("zod");
  const dummy = tool({ description: "stub", inputSchema: z.object({}), execute: async () => "ok" });
  const connect = await import("../tools/connect-issue-tracker");
  const { issueTrackerLoaded } = await vi.importActual<typeof import("../tools/file-bug-report")>("../tools/file-bug-report");
  return {
    tools: {},
    createExecuteCodeTool: () => dummy,
    createFileBugReportTool: () => dummy,
    issueTrackerLoaded,
    ...connect,
  };
});

const state = vi.hoisted(() => ({ connected: false, trackerTools: false }));
vi.mock("../oauth/tokens", () => ({ isConnected: async () => state.connected }));
vi.mock("../mcp/identity", () => ({
  trackerConnection: async () =>
    state.connected ? { connected: true, identity: { id: "user-bob", name: "Bob", role: "member" } } : { connected: false },
}));
vi.mock("../mcp", async () => {
  const { tool } = await import("ai");
  const { z } = await import("zod");
  const search = tool({ description: "search issues", inputSchema: z.object({}), execute: async () => "[]" });
  return {
    loadMcpTools: async () => ({
      tools: state.trackerTools ? { "issue-tracker_search_issues": search } : {},
      outcomes: [],
      close: async () => {},
    }),
  };
});

const { default: chatRoutes } = await import("./chat");

const env = { ENVIRONMENT: "production", CLERK_SECRET_KEY: "sk", CLERK_PUBLISHABLE_KEY: "pk", DB: {} } as unknown as AppEnv["Bindings"];
const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set("userId", "user_1");
    await next();
  })
  .route("/api", chatRoutes);
const executionCtx = { waitUntil: () => {}, passThroughException: () => {} } as unknown as ExecutionContext;

type Sent = { tools?: { function: { name: string } }[]; messages: { role: string; content: unknown }[] };

/** A gateway that answers each request with the next scripted reply, and records what it was sent (sent[0] is the agent's first step). */
function gateway(...replies: ("text" | "connect")[]) {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Sent & { stream?: boolean };
    // Later requests (the follow-up call) get plain text, which fails its schema and is dropped.
    sent.push(body);
    const reply = replies.shift() ?? "text";
    const id = "c1";
    const delta =
      reply === "connect"
        ? { role: "assistant", tool_calls: [{ index: 0, id: "tc1", type: "function", function: { name: "connectIssueTracker", arguments: "{}" } }] }
        : { role: "assistant", content: "Here are your issues." };
    const chunks = [
      { id, object: "chat.completion.chunk", choices: [{ index: 0, delta }] },
      {
        id,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: {}, finish_reason: reply === "connect" ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      },
    ];
    const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(text, { headers: { "content-type": "text/event-stream" } });
  });
  return sent;
}

const post = (messages: unknown[]) =>
  app.request(
    "/api/chat",
    { method: "POST", body: JSON.stringify({ messages, model: "@cf/google/gemma-4-26b-a4b-it" }) },
    env,
    executionCtx
  );
const ask = { id: "m1", role: "user", parts: [{ type: "text", text: "list my issues" }] };
const toolNames = (s: Sent) => (s.tools ?? []).map((t) => t.function.name);

beforeEach(() => {
  state.connected = false;
  state.trackerTools = false;
});
afterEach(() => vi.unstubAllGlobals());

describe("in-chat connect request", () => {
  it("offers connectIssueTracker to an unconnected user and pauses for approval", async () => {
    const sent = gateway("connect");
    const text = await (await post([ask])).text();
    expect(toolNames(sent[0])).toContain("connectIssueTracker");
    expect(String(sent[0].messages[0].content)).toMatch(/call the connectIssueTracker tool/);
    expect(text).toContain('"type":"tool-approval-request"');
  });

  it("doesn't offer it to a connected user", async () => {
    state.connected = true;
    state.trackerTools = true;
    const sent = gateway("text");
    await (await post([ask])).text();
    expect(toolNames(sent[0])).not.toContain("connectIssueTracker");
    expect(toolNames(sent[0])).toContain("issue-tracker_search_issues");
    expect(String(sent[0].messages[0].content)).not.toMatch(/connectIssueTracker/);
  });

  it("after the user connects and approves, runs the call and continues with the tracker's tools", async () => {
    state.connected = true;
    state.trackerTools = true;
    const sent = gateway("text");
    const paused = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: "tool-connectIssueTracker",
          toolCallId: "tc1",
          state: "approval-responded",
          input: {},
          approval: { id: "ap1", approved: true },
        },
      ],
    };
    const text = await (await post([ask, paused])).text();

    expect(text).toContain("Here are your issues.");
    expect(toolNames(sent[0])).toContain("issue-tracker_search_issues");
    expect(toolNames(sent[0])).not.toContain("connectIssueTracker");
    const toolResult = JSON.stringify(sent[0].messages.filter((m) => m.role === "tool"));
    expect(toolResult).toContain('\\"connected\\":true');
    expect(toolResult).toContain("Bob");
    // The follow-up call (the last request) sees the approved call's result too.
    expect(sent.length).toBe(2);
    expect(JSON.stringify(sent[1].messages)).toContain("Bob");
  });

  it("tells the model when the user declined", async () => {
    const sent = gateway("text");
    const declined = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: "tool-connectIssueTracker",
          toolCallId: "tc1",
          state: "approval-responded",
          input: {},
          approval: { id: "ap1", approved: false, reason: "The user chose not to connect the issue tracker." },
        },
      ],
    };
    await (await post([ask, declined])).text();
    expect(JSON.stringify(sent[0].messages.filter((m) => m.role === "tool"))).toContain("chose not to connect");
    // The prompt keeps the model from pointing at a Connect button that's gone.
    expect(String(sent[0].messages[0].content)).toMatch(/don't tell them to click it/);
  });
});
