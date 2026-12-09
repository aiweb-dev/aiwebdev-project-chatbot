import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { deriveProgress, progressLabel } from "./progress";

const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] };
const assistant = (...parts: UIMessage["parts"]): UIMessage => ({ id: "a1", role: "assistant", parts });
const label = (...args: Parameters<typeof deriveProgress>) => {
  const progress = deriveProgress(...args);
  return progress ? progressLabel(progress) : null;
};

const docsCall = (state: string) =>
  ({ type: "dynamic-tool", toolName: "cf-docs_search_docs", toolCallId: "t1", state, input: {} }) as unknown as UIMessage["parts"][number];

describe("deriveProgress", () => {
  it("before the first part: Thinking", () => {
    expect(label("submitted", user)).toBe("Thinking…");
    expect(label("streaming", user)).toBe("Thinking…");
  });

  it("a reply that has started but shows nothing yet is still Thinking, not Working", () => {
    expect(label("streaming", assistant({ type: "step-start" }))).toBe("Thinking…");
    expect(label("streaming", assistant({ type: "step-start" }, { type: "text", text: "", state: "streaming" }))).toBe("Thinking…");
  });

  it("hidden while reasoning or text streams", () => {
    expect(label("streaming", assistant({ type: "reasoning", text: "Hmm", state: "streaming" }))).toBeNull();
    expect(label("streaming", assistant({ type: "text", text: "Hel", state: "streaming" }))).toBeNull();
  });

  it("names the tool that's running", () => {
    expect(label("streaming", assistant(docsCall("input-streaming")))).toBe("Running cf-docs_search_docs…");
    expect(label("streaming", assistant(docsCall("input-available")))).toBe("Running cf-docs_search_docs…");
    const staticTool = { type: "tool-executeCode", toolCallId: "t2", state: "input-available", input: {} } as unknown as UIMessage["parts"][number];
    expect(label("streaming", assistant(staticTool))).toBe("Running executeCode…");
  });

  it("an approved call resuming is running, not waiting", () => {
    expect(label("streaming", assistant(docsCall("approval-responded")))).toBe("Running cf-docs_search_docs…");
  });

  it("between steps: Working", () => {
    expect(label("streaming", assistant(docsCall("output-available"), { type: "step-start" }))).toBe("Working…");
    expect(label("streaming", assistant(docsCall("output-error")))).toBe("Working…");
    expect(label("streaming", assistant({ type: "reasoning", text: "Done thinking", state: "done" }))).toBe("Working…");
  });

  it("hidden while a confirmation or connect card waits for the user", () => {
    expect(label("streaming", assistant(docsCall("approval-requested")))).toBeNull();
  });

  it("hidden once the answer's text has finished (only follow-ups are still coming)", () => {
    expect(label("streaming", assistant(docsCall("output-available"), { type: "text", text: "Answer.", state: "done" }))).toBeNull();
  });

  it("hidden when no reply is in flight", () => {
    expect(label("ready", user)).toBeNull();
    expect(label("error", user)).toBeNull();
  });
});
