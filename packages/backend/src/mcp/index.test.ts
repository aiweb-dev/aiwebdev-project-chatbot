import { afterEach, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod";

const servers = vi.hoisted(() => [] as unknown[]);
const loaders = vi.hoisted(() => new Map<string, () => Promise<unknown>>());
vi.mock("./config", () => ({ getMcpServers: () => servers }));
vi.mock("./ai-sdk-loader", () => ({ aiSdkLoader: async () => ({ tools: {}, close: async () => {} }) }));
vi.mock("./raw-loader", () => ({
  rawLoader: async (server: { name: string }) => loaders.get(server.name)!(),
}));

const { loadMcpTools } = await import("./index");

const env = {} as never;
const ctx = { userId: "user_1", local: true };
const noop = tool({ description: "t", inputSchema: z.object({}), execute: async () => "ok" });
const server = (name: string, extra: object = {}) => ({ name, url: `https://${name}.test`, enabled: true, ...extra });

afterEach(() => {
  servers.length = 0;
  loaders.clear();
  vi.useRealTimers();
});

describe("loadMcpTools outcomes", () => {
  it("reports a timed-out server as skipped with reason timeout, and the others as loaded", async () => {
    vi.useFakeTimers();
    servers.push(server("cf-docs"), server("deepwiki"));
    loaders.set("cf-docs", async () => ({ tools: { search: noop }, close: async () => {} }));
    loaders.set("deepwiki", () => new Promise(() => {})); // never connects
    const pending = loadMcpTools(env, ctx);
    await vi.advanceTimersByTimeAsync(5001);
    const { tools, outcomes } = await pending;
    expect(Object.keys(tools)).toEqual(["cf-docs_search"]);
    expect(outcomes).toEqual([
      { name: "cf-docs", status: "loaded", tools: 1 },
      expect.objectContaining({ name: "deepwiki", status: "skipped", reason: "timeout" }),
    ]);
  });

  it("reports a failing server as skipped with reason error and a capped message", async () => {
    servers.push(server("deepwiki"));
    loaders.set("deepwiki", async () => {
      throw new Error("HTTP 502 " + "x".repeat(500));
    });
    const { outcomes } = await loadMcpTools(env, ctx);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ name: "deepwiki", status: "skipped", reason: "error" });
    expect((outcomes[0] as { error: string }).error.length).toBeLessThanOrEqual(301);
  });

  it("reports a server with no credential for this request", async () => {
    servers.push(server("issue-tracker", { credential: async () => null }));
    loaders.set("issue-tracker", async () => {
      throw new Error("should not connect");
    });
    const { outcomes } = await loadMcpTools(env, ctx);
    expect(outcomes).toEqual([{ name: "issue-tracker", status: "skipped", reason: "no credential" }]);
  });

  it("passes on tools a loader left out for an invalid definition", async () => {
    servers.push(server("issue-tracker"));
    loaders.set("issue-tracker", async () => ({
      tools: { a: noop },
      skippedTools: [{ name: "bad", reason: "invalid x-mcp-header" }],
      close: async () => {},
    }));
    const { outcomes } = await loadMcpTools(env, ctx);
    expect(outcomes).toEqual([
      { name: "issue-tracker", status: "loaded", tools: 1, skippedTools: [{ name: "bad", reason: "invalid x-mcp-header" }] },
    ]);
  });
});
