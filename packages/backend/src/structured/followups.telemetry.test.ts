import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";

const generateText = vi.fn();
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: (args: unknown) => generateText(args),
}));

import { generateFollowups } from "./followups";

const messages = [{ role: "user" as const, content: "hi" }];
const model = {} as LanguageModel;

describe("generateFollowups telemetry", () => {
  beforeEach(() => {
    generateText.mockReset();
    generateText.mockResolvedValue({ output: { suggestions: ["a", "b", "c"] } });
  });

  it("passes the turn's runtimeContext and telemetry to the model call", async () => {
    const runtimeContext = { sessionId: "chat-1", userId: "u1", model: "openai/gpt-6-luna" };
    const telemetry = { functionId: "openai-chat" };
    await generateFollowups({ model, messages, withTitle: false, runtimeContext, telemetry });
    const args = generateText.mock.calls[0][0];
    expect(args.runtimeContext).toBe(runtimeContext);
    expect(args.telemetry).toBe(telemetry);
  });

  it("leaves them off when omitted", async () => {
    await generateFollowups({ model, messages, withTitle: false });
    const args = generateText.mock.calls[0][0];
    expect("runtimeContext" in args).toBe(false);
    expect("telemetry" in args).toBe(false);
  });
});
