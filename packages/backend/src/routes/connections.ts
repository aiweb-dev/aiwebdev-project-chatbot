import { Hono } from "hono";
import type { AppEnv } from "../types";
import { getMcpServers, issueTrackerAuth } from "../mcp/config";
import { trackerConnection, type TrackerIdentity } from "../mcp/identity";
import { errorMessage, requestLog } from "../logging";

const connections = new Hono<AppEnv>();

export interface ConnectionEntry {
  name: string;
  title: string;
  status: "connected" | "not_connected" | "unavailable" | "public";
  identity?: TrackerIdentity;
  /** Whether the user can connect, switch user or disconnect it here (OAuth only; dev tokens are set in .dev.vars). */
  canManage: boolean;
}

/** Each MCP server and the signed-in user's connection to it. Tokens are never included. */
connections.get("/connections", async (c) => {
  const owner = c.get("userId");
  const log = requestLog(c);
  const servers = getMcpServers(c.env).filter((server) => server.enabled);

  const entries = await Promise.all(
    servers.map(async (server): Promise<ConnectionEntry> => {
      const base = { name: server.name, title: server.title ?? server.name };
      if (!server.credential) return { ...base, status: "public", canManage: false };
      const canManage = issueTrackerAuth(c.env) === "oauth";
      try {
        const result = await trackerConnection(c.env, owner);
        if (!result.connected) return { ...base, status: "not_connected", canManage };
        return { ...base, status: "connected", ...(result.identity && { identity: result.identity }), canManage };
      } catch (error) {
        log.warn("Connection status unavailable", { connections: { server: server.name, error: errorMessage(error) } });
        return { ...base, status: "unavailable", canManage };
      }
    })
  );

  return c.json({ servers: entries });
});

export default connections;
