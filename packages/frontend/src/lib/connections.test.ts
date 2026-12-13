import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnectionsStore, personaLabel, trackerEntry, type ConnectionEntry, type ConnectionsDeps } from "./connections";

vi.mock("@/lib/auth", () => ({ apiFetch: fetch }));

/** A BroadcastChannel stand-in shared by every "tab" (and the popup's result page) in a test. */
function channelBus() {
  const members = new Set<{ deliver: (data: unknown) => void }>();
  const make = () => {
    const listeners: ((event: MessageEvent) => void)[] = [];
    const member = { deliver: (data: unknown) => listeners.forEach((l) => l({ data } as MessageEvent)) };
    members.add(member);
    return {
      // Like BroadcastChannel: every other member hears it, the sender doesn't.
      postMessage: (data: unknown) => members.forEach((m) => m !== member && m.deliver(data)),
      addEventListener: (_type: string, l: (event: MessageEvent) => void) => void listeners.push(l),
      close: () => void members.delete(member),
    } as unknown as BroadcastChannel;
  };
  /** The popup's result page posting from its own window. */
  const fromPopup = (result: string) => make().postMessage({ type: "issue-tracker", result });
  return { make, fromPopup };
}

const tracker = (over: Partial<ConnectionEntry> = {}): ConnectionEntry => ({
  name: "issue-tracker",
  title: "Issue tracker",
  status: "not_connected",
  canManage: true,
  ...over,
});
const bob = tracker({ status: "connected", identity: { id: "user-bob", name: "Bob", role: "member" } });

function setup({ blocked = false } = {}) {
  let server = tracker();
  const calls: { url: string; method: string }[] = [];
  const opened: { url: string; popup: { closed: boolean; location: { href: string } } }[] = [];
  const assigned: string[] = [];
  const bus = channelBus();
  const deps: ConnectionsDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url === "/oauth/disconnect") server = tracker();
      return new Response(JSON.stringify({ servers: [server] }));
    }) as typeof fetch,
    open: (url) => {
      if (blocked) return null;
      const popup = { closed: false, location: { href: url } };
      opened.push({ url, popup });
      return popup as unknown as Window;
    },
    assign: (url) => void assigned.push(url),
    path: () => "/c/abc",
    channel: bus.make,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  };
  return {
    store: createConnectionsStore(deps),
    deps,
    bus,
    calls,
    opened,
    assigned,
    setServer: (entry: ConnectionEntry) => void (server = entry),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("connections store", () => {
  it("loads the connection list", async () => {
    const { store, setServer } = setup();
    setServer(bob);
    await store.refresh();
    expect(personaLabel(trackerEntry(store.getSnapshot()))).toBe("Bob (member)");
  });

  it("connect: opens the popup and resolves when the result page says connected", async () => {
    const { store, bus, opened, setServer } = setup();
    const outcome = store.connect();
    expect(opened[0].url).toBe("/oauth/connect?mode=popup");
    setServer(bob);
    bus.fromPopup("connected");
    expect(await outcome).toBe("connected");
    expect(trackerEntry(store.getSnapshot())?.status).toBe("connected");
  });

  it("connect: resolves denied when the user refuses consent", async () => {
    const { store, bus } = setup();
    const outcome = store.connect();
    bus.fromPopup("denied");
    expect(await outcome).toBe("denied");
    expect(trackerEntry(store.getSnapshot())?.status).toBe("not_connected");
  });

  it("connect: resolves closed when the popup closes without a result", async () => {
    const { store, opened } = setup();
    const outcome = store.connect();
    opened[0].popup.closed = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(await outcome).toBe("closed");
  });

  it("connect: a late result after closing still counts", async () => {
    const { store, bus, opened, setServer } = setup();
    const outcome = store.connect();
    opened[0].popup.closed = true;
    await vi.advanceTimersByTimeAsync(600);
    setServer(bob);
    bus.fromPopup("connected");
    expect(await outcome).toBe("connected");
  });

  it("connect: falls back to a same-tab login when the popup is blocked", async () => {
    const { store, assigned } = setup({ blocked: true });
    expect(await store.connect()).toBe("redirected");
    expect(assigned).toEqual(["/oauth/connect?return_to=%2Fc%2Fabc"]);
  });

  it("another tab's connect updates this tab", async () => {
    const tabA = setup();
    // Tab B shares tab A's server and channel.
    const tabB = createConnectionsStore({ ...tabA.deps });
    await tabB.refresh();
    expect(trackerEntry(tabB.getSnapshot())?.status).toBe("not_connected");
    const outcome = tabA.store.connect();
    tabA.setServer(bob);
    tabA.bus.fromPopup("connected");
    await outcome;
    await vi.waitFor(() => expect(trackerEntry(tabB.getSnapshot())?.status).toBe("connected"));
  });

  it("disconnect: posts to other tabs, which refresh", async () => {
    const tabA = setup();
    tabA.setServer(bob);
    const tabB = createConnectionsStore({ ...tabA.deps });
    await tabB.refresh();
    expect(trackerEntry(tabB.getSnapshot())?.status).toBe("connected");
    await tabA.store.disconnect();
    expect(tabA.calls).toContainEqual({ url: "/oauth/disconnect", method: "POST" });
    await vi.waitFor(() => expect(trackerEntry(tabB.getSnapshot())?.status).toBe("not_connected"));
  });

  it("switch user: opens the popup first, disconnects, then navigates it to the login", async () => {
    const { store, bus, opened, calls, setServer } = setup();
    setServer(bob);
    const outcome = store.switchUser();
    expect(opened[0].url).toBe("about:blank");
    await vi.waitFor(() => expect(opened[0].popup.location.href).toBe("/oauth/connect?mode=popup"));
    expect(calls.findIndex((c) => c.url === "/oauth/disconnect")).toBeGreaterThanOrEqual(0);
    setServer(tracker({ status: "connected", identity: { id: "user-carol", name: "Carol", role: "viewer" } }));
    bus.fromPopup("connected");
    expect(await outcome).toBe("connected");
    expect(personaLabel(trackerEntry(store.getSnapshot()))).toBe("Carol (viewer)");
  });
});
