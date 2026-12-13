import { tool } from "ai";
import { z } from "zod";
import type { AppEnv } from "../types";
import { trackerConnection, type TrackerIdentity } from "../mcp/identity";
import { isConnected } from "../oauth/tokens";

export const CONNECT_ISSUE_TRACKER = "connectIssueTracker";

export interface ConnectIssueTrackerOutput {
  connected: boolean;
  persona?: Pick<TrackerIdentity, "name" | "role">;
  note: string;
}

/**
 * Asks the user to connect the issue tracker (design D1). It needs approval,
 * so the call pauses and the chat shows a Connect card. The card approves once
 * the popup login succeeds, and useChat resends. `execute` runs on that
 * resend, when the user is connected and the tracker's tools have loaded, so
 * the model can carry on. The route keeps this tool registered in OAuth mode
 * and only lists it in `activeTools` while the user isn't connected: the
 * approved call still needs its `execute` after they connect.
 */
export function createConnectIssueTrackerTool(env: AppEnv["Bindings"], owner: string) {
  return tool({
    description:
      "Ask the user to connect the team's issue tracker. Call this when they want something that needs it (issues, projects, filing a bug report) and it isn't connected. The chat shows them a Connect button; wait for the result, then continue their request.",
    inputSchema: z.object({}),
    needsApproval: true,
    execute: async (): Promise<ConnectIssueTrackerOutput> => {
      let connected: boolean;
      let persona: ConnectIssueTrackerOutput["persona"];
      try {
        const result = await trackerConnection(env, owner);
        connected = result.connected;
        if (result.connected && result.identity) persona = { name: result.identity.name, role: result.identity.role };
      } catch {
        // Connected, but the tracker didn't answer whoami: no persona to name.
        connected = await isConnected(env.DB, owner);
      }
      if (!connected) {
        return { connected, note: "The issue tracker still isn't connected. Tell the user it's needed for this request." };
      }
      const as = persona ? ` as ${persona.name}${persona.role ? ` (${persona.role})` : ""}` : "";
      return { connected, ...(persona && { persona }), note: `The issue tracker is now connected${as}. Continue the user's request.` };
    },
  });
}
