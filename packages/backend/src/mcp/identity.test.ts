import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../types";

const withCredentials = vi.fn();
vi.mock("./index", () => ({ withCredentials: (...args: unknown[]) => withCredentials(...args) }));

const { trackerConnection, invalidateTrackerIdentity } = await import("./identity");

const env = { ISSUE_TRACKER_URL: "https://tracker.example/mcp", ENVIRONMENT: "production" } as AppEnv["Bindings"];
const connected = (token = "t") =>
  withCredentials.mockImplementation(async (server) => ({ ...server, headers: { authorization: `Bearer ${token}` } }));

type Body = { method?: string; params?: { name?: string } };

/** A tracker whose tools/list and tools/call answers come from the given handlers. */
function stubTracker({ tools = ["whoami"], whoami = '{"id":"user-bob","name":"Bob","role":"member"}' } = {}) {
  const calls: Body[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as Body;
    calls.push(body);
    const result =
      body.method === "tools/list"
        ? { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) }
        : { content: [{ type: "text", text: whoami }] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
  });
  return calls;
}

let owner = 0;
const nextOwner = () => `user_${++owner}`;

beforeEach(() => withCredentials.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe("trackerConnection", () => {
  it("reports the tracker's identity for a connected owner", async () => {
    connected();
    stubTracker();
    expect(await trackerConnection(env, nextOwner())).toEqual({
      connected: true,
      identity: { id: "user-bob", name: "Bob", role: "member" },
    });
  });

  it("is not connected without a credential, and calls nothing", async () => {
    withCredentials.mockResolvedValue(null);
    const calls = stubTracker();
    expect(await trackerConnection(env, nextOwner())).toEqual({ connected: false });
    expect(calls).toHaveLength(0);
  });

  it("is connected with no identity when the tracker has no whoami", async () => {
    connected();
    stubTracker({ tools: ["search_issues"] });
    expect(await trackerConnection(env, nextOwner())).toEqual({ connected: true });
  });

  it("is connected with no identity when whoami's answer doesn't parse", async () => {
    connected();
    stubTracker({ whoami: "who knows" });
    expect(await trackerConnection(env, nextOwner())).toEqual({ connected: true });
  });

  it("throws when the tracker can't be reached", async () => {
    connected();
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(trackerConnection(env, nextOwner())).rejects.toThrow();
  });

  it("caches per owner for 60 s, until invalidated", async () => {
    connected();
    const calls = stubTracker();
    const id = nextOwner();
    await trackerConnection(env, id, 0);
    await trackerConnection(env, id, 59_000);
    const whoamiCalls = () => calls.filter((c) => c.method === "tools/call").length;
    expect(whoamiCalls()).toBe(1);

    await trackerConnection(env, id, 61_000);
    expect(whoamiCalls()).toBe(2);

    invalidateTrackerIdentity(id);
    await trackerConnection(env, id, 62_000);
    expect(whoamiCalls()).toBe(3);
  });

  it("misses the cache when the owner's token changes (switch user)", async () => {
    connected("bob-token");
    const calls = stubTracker();
    const id = nextOwner();
    await trackerConnection(env, id, 0);
    connected("carol-token");
    await trackerConnection(env, id, 1_000);
    expect(calls.filter((c) => c.method === "tools/call")).toHaveLength(2);
  });
});
