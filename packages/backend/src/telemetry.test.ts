import { describe, expect, it } from "vitest";
import { enrichSpan } from "./telemetry";

describe("enrichSpan", () => {
  it("labels spans with the Clerk user id and chat id", () => {
    const attrs = enrichSpan({ runtimeContext: { userId: "user_alice", sessionId: "chat-1" } } as never);
    expect(attrs).toMatchObject({ "langfuse.user.id": "user_alice", "langfuse.session.id": "chat-1" });
  });

  it("records the model id and effort", () => {
    const attrs = enrichSpan({ runtimeContext: { userId: "user_alice", model: "openai/gpt-6-luna", effort: "low" } } as never);
    expect(attrs).toMatchObject({ "chat.model": "openai/gpt-6-luna", "chat.effort": "low" });
  });
});
