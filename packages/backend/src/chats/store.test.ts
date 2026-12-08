import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { fallbackTitle } from "./store";

const user = (text: string): UIMessage => ({ id: "u", role: "user", parts: [{ type: "text", text }] });

describe("fallbackTitle", () => {
  it("uses the first user message", () => {
    expect(fallbackTitle([user("  Say hi\n in 5 words ")])).toBe("Say hi in 5 words");
  });

  it("shortens long messages to 60 characters", () => {
    const title = fallbackTitle([user("x".repeat(200))]);
    expect(title).toHaveLength(60);
    expect(title?.endsWith("...")).toBe(true);
  });

  it("has nothing to offer without user text", () => {
    expect(fallbackTitle([])).toBeUndefined();
  });
});
