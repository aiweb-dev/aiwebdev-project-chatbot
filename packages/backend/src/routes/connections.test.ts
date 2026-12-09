import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";

// A plain stub rather than vi.fn(): with a beforeEach hook, Vitest 5 reported a
// rejecting vi.fn() as a test failure even though the route catches the error.
let answer: () => Promise<unknown> = async () => ({ connected: false });
const calls: unknown[][] = [];
vi.mock("../mcp/identity", () => ({
  trackerConnection: (...args: unknown[]) => {
    calls.push(args);
    return answer();
  },
}));
const answerWith = (value: unknown) => (answer = async () => value);

const { default: connectionsRoutes } = await import("./connections");

const deployed = { ENVIRONMENT: "production", ISSUE_TRACKER_URL: "https://tracker.example/mcp" } as AppEnv["Bindings"];
const local = { ENVIRONMENT: "development" } as AppEnv["Bindings"];

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set("userId", "user_test");
    await next();
  })
  .route("/api", connectionsRoutes);

async function servers(env: AppEnv["Bindings"]) {
  const res = await app.request("/api/connections", {}, env);
  expect(res.status).toBe(200);
  const text = await res.text();
  return { text, byName: Object.fromEntries((JSON.parse(text).servers as { name: string }[]).map((s) => [s.name, s])) };
}

beforeEach(() => {
  calls.length = 0;
});

describe("GET /api/connections", () => {
  it("lists an unconnected tracker, and the docs servers as public", async () => {
    answerWith({ connected: false });
    const { byName } = await servers(deployed);
    expect(byName["issue-tracker"]).toEqual({ name: "issue-tracker", title: "Issue tracker", status: "not_connected", canManage: true });
    expect(byName["cf-docs"]).toMatchObject({ title: "Cloudflare Docs", status: "public", canManage: false });
    expect(byName["deepwiki"]).toMatchObject({ title: "DeepWiki", status: "public", canManage: false });
    expect(calls).toEqual([[deployed, "user_test"]]);
  });

  it("shows the connected persona and role", async () => {
    answerWith({ connected: true, identity: { id: "user-bob", name: "Bob", role: "member" } });
    const { byName } = await servers(deployed);
    expect(byName["issue-tracker"]).toEqual({
      name: "issue-tracker",
      title: "Issue tracker",
      status: "connected",
      identity: { id: "user-bob", name: "Bob", role: "member" },
      canManage: true,
    });
  });

  it("shows connected with no identity when the tracker doesn't report one", async () => {
    answerWith({ connected: true });
    const { byName } = await servers(deployed);
    expect(byName["issue-tracker"]).toEqual({ name: "issue-tracker", title: "Issue tracker", status: "connected", canManage: true });
  });

  it("shows the tracker as unavailable when it can't be reached", async () => {
    answer = async () => {
      throw new Error("fetch failed");
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { byName } = await servers(deployed);
    expect(byName["issue-tracker"]).toMatchObject({ status: "unavailable" });
    // Noted on the request's record (a detached one here), not printed.
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("shows the development persona, without manage actions", async () => {
    answerWith({ connected: true, identity: { id: "user-carol", name: "Carol", role: "viewer" } });
    const { byName } = await servers(local);
    expect(byName["issue-tracker"]).toMatchObject({ status: "connected", identity: { name: "Carol", role: "viewer" }, canManage: false });
  });

  it("returns only the listed fields, never a token", async () => {
    answerWith({ connected: true, identity: { id: "user-bob", name: "Bob", role: "member" } });
    const { text, byName } = await servers(deployed);
    for (const entry of Object.values(byName)) {
      expect(Object.keys(entry).every((k) => ["name", "title", "status", "identity", "canManage"].includes(k))).toBe(true);
    }
    expect(text).not.toMatch(/token|bearer/i);
  });
});
