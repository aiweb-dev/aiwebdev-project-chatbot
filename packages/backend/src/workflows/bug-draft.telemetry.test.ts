import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";

const generateText = vi.fn();
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: (args: unknown) => generateText(args),
}));

import { draftBugReport } from "./bug-draft";

const draft = {
  title: "Chat stream fails when MCP server times out",
  summary: "POST /api/chat returns an error when deepwiki takes too long.",
  stepsToReproduce: ["Send any chat message"],
  severity: "high",
  component: "mcp",
};
const model = {} as LanguageModel;

describe("draftBugReport telemetry", () => {
  beforeEach(() => {
    generateText.mockReset();
    generateText.mockResolvedValue({ output: draft });
  });

  it("passes runtimeContext and telemetry to the model call", async () => {
    const runtimeContext = { sessionId: "chat-1", userId: "u1" };
    const telemetry = { functionId: "openai-chat" };
    await draftBugReport({ model, redactedLog: "boom", runtimeContext, telemetry });
    const args = generateText.mock.calls[0][0];
    expect(args.runtimeContext).toBe(runtimeContext);
    expect(args.telemetry).toBe(telemetry);
  });

  it("leaves them off when omitted", async () => {
    await draftBugReport({ model, redactedLog: "boom" });
    const args = generateText.mock.calls[0][0];
    expect("runtimeContext" in args).toBe(false);
    expect("telemetry" in args).toBe(false);
  });
});
