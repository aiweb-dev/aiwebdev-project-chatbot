import type { ToolSet } from "ai";
import type { AppEnv } from "../types";
import type { McpConnection, McpHooks, McpServerConfig, McpServerOutcome, McpToolLoader } from "./types";
import { errorMessage } from "../logging";
import type { CredentialContext } from "./credentials";
import { getMcpServers } from "./config";
import { aiSdkLoader } from "./ai-sdk-loader";
import { rawLoader } from "./raw-loader";

const CONNECT_TIMEOUT_MS = 5000;

class ConnectTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new ConnectTimeout(
              `${label}: connect timed out after ${CONNECT_TIMEOUT_MS}ms`
            )
          ),
        CONNECT_TIMEOUT_MS
      )
    ),
  ]);
}

/** Merges the server's per-request credential into its headers; null → skip. */
export async function withCredentials(
  server: McpServerConfig,
  ctx: CredentialContext
): Promise<McpServerConfig | null> {
  if (!server.credential) return server;
  const headers = await server.credential(ctx);
  if (!headers) return null;
  return { ...server, headers: { ...server.headers, ...headers } };
}

export async function loadMcpTools(
  env: AppEnv["Bindings"],
  ctx: Omit<CredentialContext, "env">,
  hooks?: McpHooks
): Promise<{ tools: ToolSet; close: () => Promise<void>; outcomes: McpServerOutcome[] }> {
  const loader: McpToolLoader =
    env.MCP_IMPL === "ai-sdk" ? aiSdkLoader : rawLoader;
  const enabled = getMcpServers(env).filter((server) => server.enabled);

  const results = await Promise.allSettled(
    enabled.map((server) =>
      withTimeout(
        // null: no credential for this request (e.g. dev tokens when deployed)
        withCredentials(server, { env, ...ctx }).then((resolved) =>
          resolved ? loader(resolved, hooks) : null
        ),
        server.name
      )
    )
  );

  const tools: ToolSet = {};
  const connections: McpConnection[] = [];
  const outcomes: McpServerOutcome[] = [];

  results.forEach((result, i) => {
    const server = enabled[i];
    if (result.status === "rejected") {
      outcomes.push({
        name: server.name,
        status: "skipped",
        reason: result.reason instanceof ConnectTimeout ? "timeout" : "error",
        error: errorMessage(result.reason),
      });
      return;
    }
    if (!result.value) {
      outcomes.push({ name: server.name, status: "skipped", reason: "no credential" });
      return;
    }
    connections.push(result.value);
    outcomes.push({
      name: server.name,
      status: "loaded",
      tools: Object.keys(result.value.tools).length,
      ...(result.value.skippedTools?.length && { skippedTools: result.value.skippedTools }),
    });
    for (const [name, remoteTool] of Object.entries(result.value.tools)) {
      tools[`${server.name}_${name}`] = remoteTool;
    }
  });

  return {
    tools,
    outcomes,
    close: async () => {
      await Promise.allSettled(connections.map((c) => c.close()));
    },
  };
}
