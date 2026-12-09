import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { afterStop } from "./stop";

const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] };
const reply = (...parts: UIMessage["parts"]): UIMessage => ({ id: "a1", role: "assistant", parts });

describe("afterStop", () => {
  it("drops a reply that showed nothing", () => {
    expect(afterStop([user, reply({ type: "step-start" })])).toEqual({ messages: [user] });
  });

  it("keeps a partial reply and marks it stopped", () => {
    const partial = reply({ type: "step-start" }, { type: "text", text: "Partial", state: "streaming" });
    expect(afterStop([user, partial])).toEqual({ messages: [user, partial], stoppedId: "a1" });
  });

  it("closes a cut-off tool call as stopped by the user", () => {
    const call = { type: "dynamic-tool", toolName: "cf-docs_search_docs", toolCallId: "t1", state: "input-available", input: { q: "x" } };
    const { messages } = afterStop([user, reply(call as never)]);
    expect(messages[1].parts[0]).toMatchObject({ state: "output-error", errorText: "Stopped by the user.", input: { q: "x" } });
  });

  it("leaves finished tool calls alone", () => {
    const done = { type: "dynamic-tool", toolName: "t", toolCallId: "t1", state: "output-available", input: {}, output: "ok" };
    expect(afterStop([user, reply(done as never)]).messages[1].parts[0]).toEqual(done);
  });

  it("changes nothing when stopped before the reply started", () => {
    expect(afterStop([user])).toEqual({ messages: [user] });
  });
});
