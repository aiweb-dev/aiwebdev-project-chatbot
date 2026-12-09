import { useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/auth";

/** Mirrors GET /api/connections (backend routes/connections.ts). */
export type ConnectionEntry = {
  name: string;
  title: string;
  status: "connected" | "not_connected" | "unavailable" | "public";
  identity?: { id: string; name: string; role: "admin" | "member" | "viewer" | null };
  canManage: boolean;
};

export type ConnectionsSnapshot =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; servers: ConnectionEntry[] };

/** How a connect attempt ended. "redirected": the popup was blocked, so the login runs in this tab. */
export type ConnectOutcome = "connected" | "denied" | "error" | "closed" | "redirected";

/** What /oauth/callback's result page posts, and what this tab posts after a disconnect. */
type ChannelMessage = { type: "issue-tracker"; result: "connected" | "denied" | "error" | "disconnected" };

const CHANNEL = "connections";
const POPUP_NAME = "issue-tracker-connect";
const POPUP_FEATURES = "popup,width=520,height=720";
/** How often to check whether the popup was closed without a result. */
const CLOSED_POLL_MS = 500;
/** After the popup closes, how long a late result message may still arrive. */
const CLOSED_GRACE_MS = 1000;

export interface ConnectionsDeps {
  fetch: typeof fetch;
  open: (url: string, name: string, features: string) => Pick<Window, "closed" | "location"> | null;
  /** Same-tab navigation, for the blocked-popup fallback. */
  assign: (url: string) => void;
  /** The current path, to return to after a same-tab login. */
  path: () => string;
  channel: () => Pick<BroadcastChannel, "postMessage" | "addEventListener" | "close">;
  setTimeout: (fn: () => void, ms: number) => unknown;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

/**
 * The browser's view of the user's MCP connections (design D4), shared by the
 * Connections menu and the connect card. It refetches on every connection
 * message from any tab (including the popup's result page) and whenever the
 * caller asks, e.g. on window focus.
 */
export function createConnectionsStore(deps: ConnectionsDeps) {
  let snapshot: ConnectionsSnapshot = { status: "loading" };
  const listeners = new Set<() => void>();
  /** Resolvers of connect() calls waiting for the popup's result. */
  const waiting = new Set<(result: ChannelMessage["result"]) => void>();
  let inflight: Promise<void> | undefined;

  const set = (next: ConnectionsSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  function refresh(): Promise<void> {
    inflight ??= deps
      .fetch("/api/connections")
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

  const channel = deps.channel();
  channel.addEventListener("message", (event) => {
    const data = (event as MessageEvent).data as Partial<ChannelMessage> | undefined;
    if (data?.type !== "issue-tracker" || !data.result) return;
    void refresh();
    if (data.result !== "disconnected") waiting.forEach((resolve) => resolve(data.result as ChannelMessage["result"]));
  });

  /**
   * Opens the tracker login in a popup and resolves when it ends. Must be
   * called straight from a click handler (popup blockers allow it only then).
   * `before` runs after the popup is open but before it navigates, so a
   * switch user can disconnect without losing the click's permission.
   */
  async function connect({ before }: { before?: () => Promise<void> } = {}): Promise<ConnectOutcome> {
    const url = "/oauth/connect?mode=popup";
    const popup = deps.open(before ? "about:blank" : url, POPUP_NAME, POPUP_FEATURES);
    if (!popup) {
      await before?.();
      deps.assign(`/oauth/connect?return_to=${encodeURIComponent(deps.path())}`);
      return "redirected";
    }
    if (before) {
      await before();
      popup.location.href = url;
    }

    const outcome = await new Promise<ConnectOutcome>((resolve) => {
      let settled = false;
      const finish = (result: ConnectOutcome) => {
        if (settled) return;
        settled = true;
        waiting.delete(onResult);
        deps.clearInterval(poll);
        resolve(result);
      };
      const onResult = (result: ChannelMessage["result"]) => finish(result === "disconnected" ? "closed" : result);
      waiting.add(onResult);
      const poll = deps.setInterval(() => {
        // Closed without a result (the user shut it), or the message is
        // still on its way: give it a moment before giving up.
        if (!popup.closed) return;
        deps.clearInterval(poll);
        deps.setTimeout(() => finish("closed"), CLOSED_GRACE_MS);
      }, CLOSED_POLL_MS);
    });
    await refresh();
    return outcome;
  }

  async function disconnect(): Promise<void> {
    await deps.fetch("/oauth/disconnect", { method: "POST" });
    // Other tabs refresh on this; this tab doesn't hear its own posts.
    channel.postMessage({ type: "issue-tracker", result: "disconnected" } satisfies ChannelMessage);
    await refresh();
  }

  /** Disconnect, then sign in again (picking another persona on the tracker's page). */
  function switchUser(): Promise<ConnectOutcome> {
    return connect({ before: disconnect });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    refresh,
    connect,
    disconnect,
    switchUser,
  };
}

export type ConnectionsStore = ReturnType<typeof createConnectionsStore>;

let store: ConnectionsStore | undefined;

/** The page's one store: loaded on first use, refreshed when the window regains focus. */
export function connectionsStore(): ConnectionsStore {
  if (!store) {
    store = createConnectionsStore({
      fetch: apiFetch,
      open: (url, name, features) => window.open(url, name, features),
      assign: (url) => window.location.assign(url),
      path: () => window.location.pathname + window.location.search,
      channel: () => new BroadcastChannel(CHANNEL),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      setInterval: (fn, ms) => window.setInterval(fn, ms),
      clearInterval: (id) => window.clearInterval(id as number),
    });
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
