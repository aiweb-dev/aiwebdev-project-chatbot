import { useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/auth";

/** Mirrors GET /api/connections (backend routes/connections.ts). */
export type ConnectionEntry = {
  name: string;
  title: string;
  status: "connected" | "unavailable" | "public";
  identity?: { id: string; name: string; role: "admin" | "member" | "viewer" | null };
  canManage: boolean;
};

export type ConnectionsSnapshot =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; servers: ConnectionEntry[] };

/**
 * The browser's view of the user's MCP connections, for the Connections menu.
 * Loaded on first use and refetched whenever the caller asks, e.g. on window
 * focus or when the menu opens.
 */
export function createConnectionsStore(fetchImpl: typeof fetch) {
  let snapshot: ConnectionsSnapshot = { status: "loading" };
  const listeners = new Set<() => void>();
  let inflight: Promise<void> | undefined;

  const set = (next: ConnectionsSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  function refresh(): Promise<void> {
    inflight ??= fetchImpl("/api/connections")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { servers: ConnectionEntry[] };
        set({ status: "ready", servers: body.servers });
      })
      .catch(() => {
        // Keep showing what we had; only a first load failing is an error.
        if (snapshot.status === "loading") set({ status: "error" });
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    refresh,
  };
}

export type ConnectionsStore = ReturnType<typeof createConnectionsStore>;

let store: ConnectionsStore | undefined;

/** The page's one store: loaded on first use, refreshed when the window regains focus. */
export function connectionsStore(): ConnectionsStore {
  if (!store) {
    store = createConnectionsStore(apiFetch);
    void store.refresh();
    window.addEventListener("focus", () => void store!.refresh());
  }
  return store;
}

export function useConnections(): ConnectionsSnapshot {
  const s = connectionsStore();
  return useSyncExternalStore(s.subscribe, s.getSnapshot);
}

/** The issue tracker's entry, once loaded. */
export function trackerEntry(snapshot: ConnectionsSnapshot): ConnectionEntry | undefined {
  return snapshot.status === "ready" ? snapshot.servers.find((s) => s.name === "issue-tracker") : undefined;
}

/** "Bob (member)", or "" when the tracker didn't say who. */
export function personaLabel(entry: ConnectionEntry | undefined): string {
  const identity = entry?.identity;
  if (!identity) return "";
  return identity.role ? `${identity.name} (${identity.role})` : identity.name;
}
