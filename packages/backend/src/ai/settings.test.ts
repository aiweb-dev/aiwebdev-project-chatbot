import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAISettingsCache, evictAISettings, resolveAISettings, SETTINGS_TTL_MS, withDevFallback } from "./settings";
import type { AppEnv } from "../types";

const env = {} as AppEnv["Bindings"];
const gateway = { accountId: "a".repeat(32), gatewayId: "chat", token: "cf-token-123" };

const user = (pub: object = {}, priv: object = {}) => ({ publicMetadata: pub, privateMetadata: priv });

beforeEach(() => clearAISettingsCache());

describe("resolveAISettings", () => {
  it("reads a valid connection and preferences", async () => {
    const fetchUser = vi.fn(async () =>
      user(
        { aiProvider: "gateway", aiModel: "anthropic/claude-sonnet-5", ollamaHost: "http://localhost:11434", ollamaModel: "qwen3:8b" },
        { aiGateway: { ...gateway, verified_at: "2026-12-01" } }
      )
    );
    expect(await resolveAISettings(env, "user_1", { fetchUser })).toEqual({
      gateway,
      provider: "gateway",
      model: "anthropic/claude-sonnet-5",
      ollamaHost: "http://localhost:11434",
      ollamaModel: "qwen3:8b",
    });
  });

  it("defaults the gateway id", async () => {
    const { gatewayId: _omit, ...partial } = gateway;
    const settings = await resolveAISettings(env, "user_1", { fetchUser: async () => user({}, { aiGateway: partial }) });
    expect(settings.gateway?.gatewayId).toBe("default");
  });

  it("treats missing metadata as not configured", async () => {
    expect(await resolveAISettings(env, "user_1", { fetchUser: async () => user() })).toEqual({
      gateway: null,
      provider: null,
      model: null,
      ollamaHost: null,
      ollamaModel: null,
    });
  });

  it("treats a malformed token or other field as not configured", async () => {
    const settings = await resolveAISettings(env, "user_1", {
      fetchUser: async () =>
        user(
          { aiModel: "../etc", ollamaHost: "ftp://example.com", aiProvider: "other" },
          { aiGateway: { ...gateway, token: "has spaces" } }
        ),
    });
    expect(settings).toMatchObject({ gateway: null, model: null, ollamaHost: null, provider: null });
  });

  it("caches for 60 seconds, then reads Clerk again", async () => {
    let clock = 0;
    const fetchUser = vi.fn(async () => user({}, { aiGateway: gateway }));
    const opts = { fetchUser, now: () => clock };
    await resolveAISettings(env, "user_1", opts);
    clock = SETTINGS_TTL_MS - 1;
    await resolveAISettings(env, "user_1", opts);
    expect(fetchUser).toHaveBeenCalledTimes(1);
    clock = SETTINGS_TTL_MS + 1;
    await resolveAISettings(env, "user_1", opts);
    expect(fetchUser).toHaveBeenCalledTimes(2);
  });

  it("re-reads Clerk after eviction", async () => {
    const fetchUser = vi.fn(async () => user({}, { aiGateway: gateway }));
    await resolveAISettings(env, "user_1", { fetchUser });
    evictAISettings("user_1");
    await resolveAISettings(env, "user_1", { fetchUser });
    expect(fetchUser).toHaveBeenCalledTimes(2);
  });
});

describe("withDevFallback", () => {
  const none = { gateway: null, provider: null, model: null, ollamaHost: null, ollamaModel: null };
  const dev = {
    ENVIRONMENT: "development",
    AI_GATEWAY_ACCOUNT_ID: gateway.accountId,
    AI_GATEWAY_ID: gateway.gatewayId,
    AI_GATEWAY_TOKEN: gateway.token,
    AI_MODEL: "openai/gpt-6-luna",
  } as AppEnv["Bindings"];

  it("fills a missing gateway and model from the environment in development", () => {
    expect(withDevFallback(none, dev)).toMatchObject({ gateway, model: "openai/gpt-6-luna" });
  });

  it("defaults the gateway id, and ignores an incomplete or malformed gateway", () => {
    const { AI_GATEWAY_ID: _id, ...noId } = dev;
    expect(withDevFallback(none, noId as AppEnv["Bindings"]).gateway).toEqual({ ...gateway, gatewayId: "default" });
    expect(withDevFallback(none, { ...dev, AI_GATEWAY_ACCOUNT_ID: "nope" }).gateway).toBeNull();
    expect(withDevFallback(none, { ENVIRONMENT: "development" } as AppEnv["Bindings"]).gateway).toBeNull();
  });

  it("never overrides what the user's metadata has", () => {
    const own = { ...none, gateway: { ...gateway, token: "own-token" }, model: "anthropic/claude-sonnet-5-5" };
    expect(withDevFallback(own, dev)).toEqual(own);
  });

  it("does nothing when deployed", () => {
    expect(withDevFallback(none, { ...dev, ENVIRONMENT: "production" })).toEqual(none);
    expect(withDevFallback(none, { ...dev, ENVIRONMENT: undefined })).toEqual(none);
  });

  it("is applied by resolveAISettings, so a user with no metadata still gets the gateway", async () => {
    clearAISettingsCache();
    const settings = await resolveAISettings(dev, "user_learner", { fetchUser: async () => user() });
    expect(settings.gateway).toEqual(gateway);
  });
});
