import { describe, expect, it, vi } from "vitest";
import { enrichSpan, flushTelemetry, initTelemetry } from "./telemetry";

describe("enrichSpan", () => {
  it("labels spans with the Clerk user id and chat id", () => {
    const attrs = enrichSpan({ runtimeContext: { userId: "user_alice", sessionId: "chat-1" } } as never);
    expect(attrs).toMatchObject({ "langfuse.user.id": "user_alice", "langfuse.session.id": "chat-1" });
  });

  it("records the model id and effort", () => {
    const attrs = enrichSpan({ runtimeContext: { userId: "user_alice", model: "openai/gpt-6-luna", effort: "low" } } as never);
    expect(attrs).toMatchObject({ "chat.model": "openai/gpt-6-luna", "chat.effort": "low" });
  });

  it("sets only the user when there is no chat id", () => {
    const attrs = enrichSpan({ runtimeContext: { userId: "user_alice" } } as never);
    expect(attrs).toEqual({ "langfuse.user.id": "user_alice" });
    expect(attrs).not.toHaveProperty("langfuse.session.id");
  });
});

describe("flushTelemetry", () => {
  it("resolves even when the Langfuse export is rejected", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    const provider = initTelemetry({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk" });
    provider.getTracer("t").startSpan("s").end();
    await expect(flushTelemetry()).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });
});
