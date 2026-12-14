import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "./reasoning";

const render = (text: string, isStreaming = false) =>
  renderToStaticMarkup(
    <Reasoning isStreaming={isStreaming} isEmpty={text.length === 0}>
      <ReasoningTrigger />
      <ReasoningContent>{text}</ReasoningContent>
    </Reasoning>
  );

describe("Reasoning", () => {
  it("renders reasoning without text as a plain line with nothing to expand", () => {
    const html = render("");
    expect(html).not.toContain("<button");
    expect(html).toContain("Thought");
  });

  it("says Thinking on that line while it streams", () => {
    const html = render("", true);
    expect(html).not.toContain("<button");
    expect(html).toContain("Thinking");
    expect(html).toContain('data-status="running"');
  });

  it("keeps the collapsible trace when there is text", () => {
    expect(render("The cache key includes the commit hash.")).toContain("<button");
  });
});
