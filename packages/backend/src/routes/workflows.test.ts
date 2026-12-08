import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";
import type { BugReportProgress } from "../workflows/progress";

const progress = vi.hoisted(() => ({ current: null as BugReportProgress | null }));
vi.mock("../workflows/progress", () => ({ readProgress: async () => progress.current }));
const { default: workflowRoutes, canAccess } = await import("./workflows");

const waiting = (userId: string | null): BugReportProgress => ({
  instanceId: "wf-1",
  userId,
  chatId: "chat-1",
  step: "approval",
  draft: null,
  dupes: [],
  result: null,
});

function setup({ caller, environment }: { caller: string; environment: "development" | "production" }) {
  const sendEvent = vi.fn(async () => {});
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("userId", caller);
    await next();
  });
  app.route("/api", workflowRoutes);
  const env = {
    ENVIRONMENT: environment,
    DB: {},
    BUG_REPORT: { get: async () => ({ sendEvent, status: async () => ({ status: "running" }) }) },
  };
  const decide = (body: unknown = { decision: "approve" }) =>
    app.request("/api/workflows/wf-1/decision", { method: "POST", body: JSON.stringify(body) }, env);
  return { decide, sendEvent };
}

describe("canAccess", () => {
  it("only the starter, in every environment", () => {
    expect(canAccess(waiting("user_bob"), "user_bob")).toBe(true);
    expect(canAccess(waiting("user_bob"), "user_carol")).toBe(false);
    // A run with no recorded starter belongs to nobody.
    expect(canAccess(waiting(null), "user_bob")).toBe(false);
  });
});

describe("POST /api/workflows/:id/decision", () => {
  it("lets the starter approve, sending the decision to the workflow", async () => {
    progress.current = waiting("user_bob");
    const { decide, sendEvent } = setup({ caller: "user_bob", environment: "production" });
    const res = await decide({ decision: "approve", edits: { severity: "critical" } });
    expect(res.status).toBe(200);
    expect(sendEvent).toHaveBeenCalledWith({
      type: "bug-approval",
      payload: { decision: "approve", edits: { severity: "critical" } },
    });
  });

  it("refuses another deployed user", async () => {
    progress.current = waiting("user_bob");
    const { decide, sendEvent } = setup({ caller: "user_carol", environment: "production" });
    expect((await decide()).status).toBe(403);
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("refuses a second user locally too", async () => {
    progress.current = waiting("user_bob");
    const { decide, sendEvent } = setup({ caller: "user_carol", environment: "development" });
    expect((await decide({ decision: "reject" })).status).toBe(403);
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("refuses a run that isn't waiting for approval", async () => {
    progress.current = { ...waiting("user_bob"), step: "done", result: { outcome: "rejected" } };
    const { decide, sendEvent } = setup({ caller: "user_bob", environment: "development" });
    expect((await decide()).status).toBe(409);
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("rejects malformed decisions and invalid edits", async () => {
    progress.current = waiting("user_bob");
    const { decide } = setup({ caller: "user_bob", environment: "development" });
    expect((await decide({ decision: "maybe" })).status).toBe(400);
    expect((await decide({ decision: "approve", edits: { severity: "urgent" } })).status).toBe(400);
  });
});
