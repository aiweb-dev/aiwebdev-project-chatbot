import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "./types";
import { registerMiddleware } from "./middleware";
import { requestLogging } from "./logging";

vi.mock("./auth/clerk", () => ({
  requireUser: () => async (c: { req: { header: (n: string) => string | undefined }; json: (b: unknown, s: number) => Response; set: (k: string, v: string) => void }, next: () => Promise<void>) => {
    if (c.req.header("x-test-auth") !== "yes") return c.json({ error: "auth_required" }, 401);
    c.set("userId", "user_1");
    await next();
  },
}));

const env = { ENVIRONMENT: "production", LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk" } as AppEnv["Bindings"];
let lines: string[];

function build() {
  const app = new Hono<AppEnv>();
  registerMiddleware(app);
  app.get("/api/ok", (c) => c.json({ ok: true }));
  app.get("/api/boom", () => {
    throw new Error("route exploded");
  });
  return app;
}
const records = () => lines.map((l) => JSON.parse(l));

beforeEach(() => {
  lines = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push(String(line)));
  }
});
afterEach(() => vi.restoreAllMocks());

describe("request logging middleware", () => {
  it("writes one record per request with the common fields", async () => {
    const res = await build().request("/api/ok", { headers: { "x-test-auth": "yes" } }, env);
    expect(res.status).toBe(200);
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({
      method: "GET",
      path: "/api/ok",
      status: 200,
      environment: "production",
      service: "chatbot",
    });
    expect(typeof records()[0].durationMs).toBe("number");
    expect(records()[0].requestId).toBeTruthy();
  });

  it("writes one record for a 401", async () => {
    const res = await build().request("/api/ok", {}, env);
    expect(res.status).toBe(401);
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ status: 401, path: "/api/ok" });
  });

  it("a route that throws writes one record with status 500 and the response is unchanged", async () => {
    const res = await build().request("/api/boom", { headers: { "x-test-auth": "yes" } }, env);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("Internal Server Error");
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ status: 500, level: "error", error: { message: "route exploded" } });
  });

  it("a logging failure doesn't change the response", async () => {
    const app = new Hono<AppEnv>();
    app.use("*", requestLogging());
    app.get("/api/ok", (c) => c.json({ ok: true }));
    // A circular value makes the record impossible to serialize.
    app.use("*", async (c, next) => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      c.get("log").set({ circular });
      await next();
    });
    const res = await app.request("/api/ok", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
