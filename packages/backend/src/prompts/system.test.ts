import { describe, expect, it, vi } from "vitest";

// Skills are raw .md imports (a Wrangler module rule), which vitest can't parse.
vi.mock("../skills", () => ({ buildSkillsPrompt: () => "" }));

const { buildSystemPrompt } = await import("./system");

describe("buildSystemPrompt", () => {
  it("tells the model the tracker is unreachable, so it doesn't promise a report", () => {
    const prompt = buildSystemPrompt({ issueTrackerUnreachable: true });
    expect(prompt).toMatch(/can't be reached/);
    expect(prompt).not.toMatch(/connectIssueTracker/);
  });

  it("asks for the connect tool, not a link or the outage notice, for a user who isn't connected", () => {
    const prompt = buildSystemPrompt({ issueTrackerNotConnected: true, issueTrackerUnreachable: true });
    expect(prompt).toMatch(/call the connectIssueTracker tool/);
    expect(prompt).not.toMatch(/\/oauth\/connect|\]\(/);
    expect(prompt).not.toMatch(/can't be reached/);
  });

  it("says nothing about the tracker when it's available", () => {
    expect(buildSystemPrompt()).not.toMatch(/can't be reached|connectIssueTracker/);
  });
});
