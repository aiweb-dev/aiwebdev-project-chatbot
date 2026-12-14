import type { UIMessage } from "ai";
import { hasVisibleParts } from "./progress";

/** The backend's `STOPPED_TOOL_ERROR` (routes/chat.ts): both sides close a cut-off call the same way. */
export const STOPPED_TOOL_ERROR = "Stopped by the user.";

const isToolPart = (part: UIMessage["parts"][number]) => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/**
 * Ends tool calls still waiting for input or output as stopped. A call with
 * no result would make the provider refuse the next turn (design D4).
 */
export function closeUnfinishedToolCalls<M extends UIMessage>(message: M): M {
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (!isToolPart(part)) return part;
      const tool = part as { state: string; input?: unknown };
      if (tool.state !== "input-streaming" && tool.state !== "input-available") return part;
      return { ...part, state: "output-error", input: tool.input ?? {}, errorText: STOPPED_TOOL_ERROR };
    }),
  };
}

/**
 * The conversation after the user pressed Stop, matching what the backend
 * saves: a reply that showed nothing is dropped, and one that did keeps its
 * parts with any cut-off tool call closed. `stoppedId` is the reply to mark.
 */
export function afterStop<M extends UIMessage>(messages: M[]): { messages: M[]; stoppedId?: string } {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return { messages };
  if (!hasVisibleParts(last)) return { messages: messages.slice(0, -1) };
  return { messages: [...messages.slice(0, -1), closeUnfinishedToolCalls(last)], stoppedId: last.id };
}
