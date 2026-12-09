import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { decrypt, encrypt } from "../oauth/crypto";

const saved: unknown[][] = [];
const deleted: unknown[][] = [];
const invalidated: string[] = [];

vi.mock("../oauth/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../oauth/client")>()),
  discover: async () => ({
    issuer: "https://tracker.example",
    authorizationEndpoint: "https://tracker.example/authorize",
    tokenEndpoint: "https://tracker.example/token",
    supportsCimd: true,
  }),
  clientIdFor: async () => "client-1",
  requestToken: async () => ({ accessToken: "secret-access", refreshToken: "secret-refresh", expiresAt: Date.now() + 3_600_000 }),
}));
vi.mock("../oauth/tokens", () => ({
  saveTokens: async (...args: unknown[]) => void saved.push(args),
  deleteTokens: async (...args: unknown[]) => void deleted.push(args),
}));
vi.mock("../mcp/identity", () => ({ invalidateTrackerIdentity: (owner: string) => void invalidated.push(owner) }));

const { default: oauthRoutes } = await import("./oauth");

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const env = {
  APP_URL: "https://chatbot.example",
  ENVIRONMENT: "production",
  ISSUE_TRACKER_URL: "https://tracker.example/mcp",
  TOKEN_ENCRYPTION_KEY: KEY,
  DB: {},
} as unknown as AppEnv["Bindings"];

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set("userId", "user_test");
    await next();
  })
  .route("/oauth", oauthRoutes);

type Mode = "popup" | "redirect";

async function cookieFor(mode: Mode | undefined, overrides: Record<string, unknown> = {}) {
  const pending = {
    state: "s1",
    verifier: "v",
    clientId: "client-1",
    issuer: "https://tracker.example",
    owner: "user_test",
    returnTo: "/c/abc",
    ...(mode && { mode }),
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
  return `issue_tracker_oauth=${encodeURIComponent(await encrypt(KEY, JSON.stringify(pending), "oauth-state"))}`;
}

const callback = async (query: string, cookie?: string) =>
  app.request(`/oauth/callback?${query}`, cookie ? { headers: { cookie } } : {}, env);

/** data-result on the page's body, or null when the page doesn't notify. */
const resultOf = (html: string) => html.match(/<body data-result="(\w+)" data-close="1">/)?.[1] ?? null;

beforeEach(() => {
  saved.length = deleted.length = invalidated.length = 0;
});

describe("/oauth/connect", () => {
  it.each([
    ["mode=popup&", "popup"],
    ["", "redirect"],
  ])("remembers the login mode (%s)", async (query, mode) => {
    const res = await app.request(`/oauth/connect?${query}return_to=/c/abc`, {}, env);
    expect(res.status).toBe(302);
    const sealed = decodeURIComponent(res.headers.get("set-cookie")!.match(/issue_tracker_oauth=([^;]+)/)![1]);
    expect(JSON.parse(await decrypt(KEY, sealed, "oauth-state"))).toMatchObject({ mode, returnTo: "/c/abc" });
  });
});

describe("/oauth/callback in popup mode", () => {
  it("stores the tokens, then serves a page that announces success and closes", async () => {
    const res = await callback("state=s1&code=the-code", await cookieFor("popup"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(resultOf(html)).toBe("connected");
    expect(saved).toHaveLength(1);
    expect(invalidated).toEqual(["user_test"]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    // Never the code or a token.
    expect(html).not.toMatch(/the-code|secret-access|secret-refresh/);
  });

  it("allows only its own inline script, by hash", async () => {
    const res = await callback("state=s1&code=c", await cookieFor("popup"));
    const script = (await res.text()).match(/<script>([\s\S]*?)<\/script>/)![1];
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
    const hash = `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain(`script-src ${hash}`);
    expect(csp).toContain("default-src 'none'");
  });

  it("announces a denied consent without storing anything", async () => {
    const res = await callback("state=s1&error=access_denied", await cookieFor("popup"));
    expect(res.status).toBe(200);
    expect(resultOf(await res.text())).toBe("denied");
    expect(saved).toHaveLength(0);
  });

  it.each([
    ["an expired login", "state=s1&code=c", { expiresAt: Date.now() - 1 }],
    ["a mismatched state", "state=other&code=c", {}],
    ["another user's login", "state=s1&code=c", { owner: "someone_else" }],
  ])("announces an error for %s", async (_label, query, overrides) => {
    const res = await callback(query, await cookieFor("popup", overrides));
    expect(res.status).toBe(400);
    expect(resultOf(await res.text())).toBe("error");
    expect(saved).toHaveLength(0);
  });

  it("announces an error when the login cookie is gone (mode unknown)", async () => {
    const res = await callback("state=s1&code=c");
    expect(res.status).toBe(400);
    expect(resultOf(await res.text())).toBe("error");
  });
});

describe("/oauth/callback in redirect mode (unchanged)", () => {
  it.each([["redirect" as const], [undefined]])("redirects back after storing the tokens (mode %s)", async (mode) => {
    const res = await callback("state=s1&code=c", await cookieFor(mode));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/c/abc");
    expect(saved).toHaveLength(1);
    expect(invalidated).toEqual(["user_test"]);
  });

  it("redirects back on a denied consent", async () => {
    const res = await callback("state=s1&error=access_denied", await cookieFor("redirect"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/c/abc");
  });

  it("shows an error page that doesn't notify other tabs", async () => {
    const res = await callback("state=other&code=c", await cookieFor("redirect"));
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(resultOf(html)).toBeNull();
    expect(html).toContain("doesn't match");
  });
});

describe("/oauth/disconnect", () => {
  it("deletes the tokens and forgets the cached identity", async () => {
    const res = await app.request("/oauth/disconnect", { method: "POST" }, env);
    expect(res.status).toBe(204);
    expect(deleted).toEqual([[{}, "user_test"]]);
    expect(invalidated).toEqual(["user_test"]);
  });
});
