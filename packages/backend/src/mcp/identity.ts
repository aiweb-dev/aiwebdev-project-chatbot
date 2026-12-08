import { z } from "zod";
import type { AppEnv } from "../types";
import { getMcpServers } from "./config";
import { withCredentials } from "./index";
import { callMcpTool, McpToolNotFoundError } from "./raw-loader";

type Bindings = AppEnv["Bindings"];

/** Who the chatbot acts as in the issue tracker, as the tracker reports it. */
export interface TrackerIdentity {
  id: string;
  name: string;
  role: "admin" | "member" | "viewer" | null;
}

export type TrackerConnection = { connected: false } | { connected: true; identity?: TrackerIdentity };

const IdentitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(["admin", "member", "viewer"]).nullable(),
});

const CACHE_TTL_MS = 60_000;
/** Per owner, tagged with a fingerprint of the credential it was fetched with. */
const cache = new Map<string, { fingerprint: string; value: TrackerConnection; expiresAt: number }>();

/** Forget the owner's cached identity: they connected, switched user or disconnected. */
export function invalidateTrackerIdentity(owner: string): void {
  cache.delete(owner);
}

/** A SHA-256 of the auth headers, so a new token (reconnect, switch user) misses the cache in every isolate. */
async function fingerprintOf(headers: Record<string, string> | undefined): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(headers ?? {}));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Whether the owner has an issue-tracker credential and, if so, who the
 * tracker says they are (its `whoami` tool; design D3). Identity is never read
 * from the access token, which is opaque to us. A tracker without `whoami`, or
 * with an answer we can't parse, gives a connection with no identity. A
 * tracker we can't reach throws, so the caller can report it as unavailable.
 */
export async function trackerConnection(env: Bindings, owner: string, now = Date.now()): Promise<TrackerConnection> {
  const server = getMcpServers(env).find((s) => s.name === "issue-tracker")!;
  const resolved = await withCredentials(server, { env, userId: owner, local: env.ENVIRONMENT === "development" });
  if (!resolved) return { connected: false };

  const fingerprint = await fingerprintOf(resolved.headers);
  const hit = cache.get(owner);
  if (hit && hit.fingerprint === fingerprint && hit.expiresAt > now) return hit.value;

  let value: TrackerConnection;
  try {
    const content = await callMcpTool(resolved, "whoami", {});
    const text = content.map((block) => block.text ?? "").join("");
    const parsed = IdentitySchema.safeParse(safeJson(text));
    value = parsed.success ? { connected: true, identity: parsed.data } : { connected: true };
  } catch (error) {
    if (!(error instanceof McpToolNotFoundError)) throw error;
    value = { connected: true };
  }
  cache.set(owner, { fingerprint, value, expiresAt: now + CACHE_TTL_MS });
  return value;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
