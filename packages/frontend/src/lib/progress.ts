import type { ChatStatus, UIMessage } from "ai";

/**
 * What the progress row under the conversation says, or null when it's hidden
 * (design D1 of responsive-chat-feedback). It fills the gap where a reply is
 * in flight but nothing on the page is moving yet: before the first part.
 */
export type Progress = { kind: "thinking" };

type Part = UIMessage["parts"][number];

/** Parts the user can see. `step-start` and `data-*` parts render nothing. */
function isVisible(part: Part): boolean {
  return part.type === "text" && part.text.length > 0;
}

/** Whether a reply shows anything yet. */
export function hasVisibleParts(message: UIMessage): boolean {
  return message.parts.some(isVisible);
}

export function deriveProgress(status: ChatStatus, last: UIMessage | undefined): Progress | null {
  if (status === "submitted") return { kind: "thinking" };
  if (status !== "streaming") return null;
  if (!last || last.role !== "assistant") return { kind: "thinking" };
  // Streaming text is its own progress.
  return hasVisibleParts(last) ? null : { kind: "thinking" };
}

export function progressLabel(progress: Progress): string {
  switch (progress.kind) {
    case "thinking":
      return "Thinking…";
  }
}
