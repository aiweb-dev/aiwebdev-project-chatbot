import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { requireUser, type Authenticator } from "./clerk";

function app(authenticate: Authenticator) {
  const hono = new Hono<AppEnv>();
  hono.use("*", requireUser(authenticate));
  hono.get("/api/me", (c) => c.json({ userId: c.get("userId") }));
  hono.get("/oauth/client-metadata.json", (c) => c.json({ public: true }));
  return hono;
}
const env = {} as AppEnv["Bindings"];

describe("requireUser", () => {
  it("answers 401 auth_required without credentials", async () => {
    const res = await app(async () => ({ userId: null })).request("/api/me", {}, env);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "auth_required" });
  });

  it("sets the user id for a valid session or API key", async () => {
    const res = await app(async () => ({ userId: "user_alice" })).request("/api/me", {}, env);
    expect(await res.json()).toEqual({ userId: "user_alice" });
  });

  it("refuses a revoked API key or a token for another party (the authenticator rejects)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await app(async () => {
      throw new Error("token invalid");
    }).request("/api/me", {}, env);
    expect(res.status).toBe(401);
    warn.mockRestore();
  });

  it("follows Clerk's handshake on a page navigation instead of answering 401", async () => {
    const headers = new Headers({ Location: "https://clerk.example.dev/v1/client/handshake?redirect_url=x" });
    headers.append("Set-Cookie", "__clerk_redirect_count=1; Path=/");
    const res = await app(async () => ({ userId: null, headers })).request("/api/me", {}, env);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://clerk.example.dev/v1/client/handshake?redirect_url=x");
    expect(res.headers.getSetCookie()).toEqual(["__clerk_redirect_count=1; Path=/"]);
  });

  it("passes Clerk's cookies on when the request is signed in", async () => {
    const headers = new Headers();
    headers.append("Set-Cookie", "__session=t; Path=/");
    headers.append("Set-Cookie", "__client_uat=1; Path=/");
    const res = await app(async () => ({ userId: "user_alice", headers })).request("/api/me", {}, env);
    expect(await res.json()).toEqual({ userId: "user_alice" });
    expect(res.headers.getSetCookie()).toEqual(["__session=t; Path=/", "__client_uat=1; Path=/"]);
  });

  it("leaves the client metadata public", async () => {
    const res = await app(async () => ({ userId: null })).request("/oauth/client-metadata.json", {}, env);
    expect(res.status).toBe(200);
  });
});

describe("authenticateWithClerk", () => {
  const bindings = {
    CLERK_SECRET_KEY: "sk_test_x",
    CLERK_PUBLISHABLE_KEY: "pk_test_x",
    APP_URL: "https://chatbot.example.dev",
  } as AppEnv["Bindings"];

  async function withState(state: unknown) {
    vi.resetModules();
    const authenticateRequest = vi.fn(async () => state);
    vi.doMock("@clerk/backend", () => ({ createClerkClient: () => ({ authenticateRequest }) }));
    const { authenticateWithClerk } = await import("./clerk");
    return { authenticateRequest, run: () => authenticateWithClerk(new Request("https://x/api/me"), bindings) };
  }

  it("returns the user id of a valid session and pins the authorized party", async () => {
    const { run, authenticateRequest } = await withState({
      isAuthenticated: true,
      toAuth: () => ({ userId: "user_alice" }),
    });
    expect((await run()).userId).toBe("user_alice");
    expect(authenticateRequest).toHaveBeenCalledWith(expect.any(Request), {
      acceptsToken: ["session_token", "api_key"],
      authorizedParties: ["https://chatbot.example.dev"],
    });
  });

  it("returns the owner of a valid API key (its subject)", async () => {
    const { run } = await withState({ isAuthenticated: true, toAuth: () => ({ subject: "user_eval" }) });
    expect((await run()).userId).toBe("user_eval");
  });

  it("refuses a revoked key, a token for another party, or an organization-owned key", async () => {
    expect((await (await withState({ isAuthenticated: false })).run()).userId).toBeNull();
    const org = await withState({ isAuthenticated: true, toAuth: () => ({ subject: "org_123" }) });
    expect((await org.run()).userId).toBeNull();
  });

  it("hands back Clerk's handshake headers for the guard to redirect with", async () => {
    const headers = new Headers({ Location: "https://clerk.example.dev/v1/client/handshake" });
    const { run } = await withState({ isAuthenticated: false, status: "handshake", headers });
    expect(await run()).toEqual({ userId: null, headers });
  });
});
