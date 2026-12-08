import { Hono } from "hono";
import type { AppEnv } from "../types";
import { getMcpServers } from "../mcp/config";
import { trackerConnection, type TrackerIdentity } from "../mcp/identity";
import { errorMessage, requestLog } from "../logging";

const connections = new Hono<AppEnv>();

export interface ConnectionEntry {
  name: string;
  title: string;
  status: "connected" | "unavailable" | "public";
  identity?: TrackerIdentity;
  /** Whether the user can connect, switch user or disconnect it here. Dev tokens are set in .dev.vars, so never. */
  canManage: boolean;
}

/** Each MCP server and the signed-in user's connection to it. Tokens are never included. */
connections.get("/connections", async (c) => {
  const owner = c.get("userId");
  const log = requestLog(c);
  const servers = getMcpServers(c.env).filter((server) => server.enabled);

  const entries = await Promise.all(
    servers.map(async (server): Promise<ConnectionEntry> => {
      const base = { name: server.name, title: server.title ?? server.name, canManage: false };
      if (!server.credential) return { ...base, status: "public" };
      try {
        // No dev token (e.g. deployed, where dev tokens don't exist): the tracker can't be used.
        const result = await trackerConnection(c.env, owner);
        if (!result.connected) return { ...base, status: "unavailable" };
        return { ...base, status: "connected", ...(result.identity && { identity: result.identity }) };
      } catch (error) {
        log.warn("Connection status unavailable", { connections: { server: server.name, error: errorMessage(error) } });
        return { ...base, status: "unavailable" };
      }
    })
  );

  return c.json({ servers: entries });
});

export default connections;
