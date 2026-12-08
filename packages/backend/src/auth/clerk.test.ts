import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { requireUser, type Authenticator } from "./clerk";

/** A stand-in for the request's record that keeps what was set on it. */
function fakeLog() {
  const fields: Record<string, unknown> = {};
  const log = { set: (f: Record<string, unknown>) => void Object.assign(fields, f) } as never;
  return { log, fields };
}

function app(authenticate: Authenticator, log?: never) {
  const hono = new Hono<AppEnv>();
  if (log) hono.use("*", async (c, next) => (c.set("log", log), next()));
  hono.use("*", requireUser(authenticate));
  hono.get("/api/me", (c) => c.json({ userId: c.get("userId") }));
  return hono;
}
const env = {} as AppEnv["Bindings"];

describe("requireUser", () => {
  it("answers 401 auth_required without credentials, noting why on the record", async () => {
    const { log, fields } = fakeLog();
    const res = await app(async () => null, log).request("/api/me", {}, env);
    expect(res.status).toBe(401);
    expect(fields).toEqual({ auth: { ok: false, reason: "no valid session or API key" } });
    expect(await res.json()).toEqual({ error: "auth_required" });
  });

  it("sets the user id for a valid session or API key, and on the record", async () => {
    const { log, fields } = fakeLog();
    const res = await app(async () => "user_alice", log).request("/api/me", {}, env);
    expect(await res.json()).toEqual({ userId: "user_alice" });
    expect(fields).toEqual({ user: { id: "user_alice" } });
  });

  it("refuses a revoked API key or a token for another party (the authenticator rejects)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { log, fields } = fakeLog();
    const res = await app(async () => {
      throw new Error("token invalid");
    }, log).request("/api/me", {}, env);
    expect(res.status).toBe(401);
    expect(fields).toEqual({ auth: { ok: false, reason: "token invalid" } });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("authenticateWithClerk", () => {
  const bindings = {
    CLERK_SECRET_KEY: "sk_test_x",
    CLERK_PUBLISHABLE_KEY: "pk_test_x",
  } as AppEnv["Bindings"];

  async function withState(state: unknown) {
    vi.resetModules();
    const authenticateRequest = vi.fn(async () => state);
    vi.doMock("@clerk/backend", () => ({ createClerkClient: () => ({ authenticateRequest }) }));
    const { authenticateWithClerk } = await import("./clerk");
    return { authenticateRequest, run: () => authenticateWithClerk(new Request("https://x/api/me"), bindings) };
  }

  it("returns the user id of a valid session", async () => {
    const { run, authenticateRequest } = await withState({
      isAuthenticated: true,
      toAuth: () => ({ userId: "user_alice" }),
    });
    expect(await run()).toBe("user_alice");
    expect(authenticateRequest).toHaveBeenCalledWith(expect.any(Request), {
      acceptsToken: ["session_token", "api_key"],
    });
  });

  it("returns the owner of a valid API key (its subject)", async () => {
    const { run } = await withState({ isAuthenticated: true, toAuth: () => ({ subject: "user_eval" }) });
    expect(await run()).toBe("user_eval");
  });

  it("refuses a revoked key or an organization-owned key", async () => {
    expect(await (await withState({ isAuthenticated: false })).run()).toBeNull();
    const org = await withState({ isAuthenticated: true, toAuth: () => ({ subject: "org_123" }) });
    expect(await org.run()).toBeNull();
  });
});
