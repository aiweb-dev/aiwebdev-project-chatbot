import type { ChatStatus, UIMessage } from "ai";

/**
 * What the progress row under the conversation says, or null when it's hidden
 * (design D1 of responsive-chat-feedback). It fills the gaps where a reply is
 * in flight but nothing on the page is moving: before the first part, while a
 * tool runs, and between agent steps.
 */
export type Progress = { kind: "thinking" } | { kind: "tool"; toolName: string } | { kind: "working" };

type Part = UIMessage["parts"][number];

const isToolPart = (part: Part) => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/** Parts the user can see. `step-start` and `data-*` parts render nothing. */
function isVisible(part: Part): boolean {
  if (part.type === "text") return part.text.length > 0;
  return part.type === "reasoning" || isToolPart(part);
}

/** Whether a reply shows anything yet: text, reasoning or a tool call. */
export function hasVisibleParts(message: UIMessage): boolean {
  return message.parts.some(isVisible);
}

function toolNameOf(part: Part): string {
  if (part.type === "dynamic-tool") return (part as { toolName: string }).toolName;
  return part.type.slice("tool-".length);
}

export function deriveProgress(status: ChatStatus, last: UIMessage | undefined): Progress | null {
  if (status === "submitted") return { kind: "thinking" };
  if (status !== "streaming") return null;
  if (!last || last.role !== "assistant") return { kind: "thinking" };

  const visible = last.parts.filter(isVisible);
  const part = visible.at(-1);
  if (!part) return { kind: "thinking" };

  if (part.type === "text" || part.type === "reasoning") {
    // Streaming text is its own progress. Finished text with nothing after it
    // is the answer, while only the follow-up suggestions are still coming.
    if (part.state === "streaming" || part.type === "text") return null;
    return { kind: "working" }; // thinking finished; the next part hasn't started
  }

  const { state } = part as { state: string };
  switch (state) {
    case "approval-requested":
      return null; // waiting on the user's card, not on the model
    case "input-streaming":
    case "input-available":
    case "approval-responded":
      return { kind: "tool", toolName: toolNameOf(part) };
    default:
      return { kind: "working" }; // output arrived; the next step hasn't shown anything yet
  }
}

export function progressLabel(progress: Progress): string {
  switch (progress.kind) {
    case "thinking":
      return "Thinking…";
    case "tool":
      return `Running ${progress.toolName}…`;
    case "working":
      return "Working…";
  }
}
