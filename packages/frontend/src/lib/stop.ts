import type { UIMessage } from "ai";
import { hasVisibleParts } from "./progress";

/**
 * The conversation after the user pressed Stop: a reply that showed nothing
 * is dropped, and one that did is kept as far as it got. `stoppedId` is the
 * reply to mark.
 */
export function afterStop<M extends UIMessage>(messages: M[]): { messages: M[]; stoppedId?: string } {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return { messages };
  if (!hasVisibleParts(last)) return { messages: messages.slice(0, -1) };
  return { messages, stoppedId: last.id };
}
