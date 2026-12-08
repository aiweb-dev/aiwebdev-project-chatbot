import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class extends Error {} }));
const { resolveDraftModel } = await import("./draft-model");
const { clearAISettingsCache } = await import("../ai/settings");

const env = { ENVIRONMENT: "production", CLERK_SECRET_KEY: "sk", CLERK_PUBLISHABLE_KEY: "pk" } as never;
const gateway = { accountId: "a".repeat(32), gatewayId: "chat", token: "gw-secret-token" };

vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({ users: { getUser: async () => ({ publicMetadata: {}, privateMetadata: userMeta.current }) } }),
}));
const userMeta = vi.hoisted(() => ({ current: {} as object }));

beforeEach(() => clearAISettingsCache());

describe("resolveDraftModel", () => {
  it("uses the conversation's model and effort", async () => {
    userMeta.current = { aiGateway: gateway };
    const { model, providerOptions } = await resolveDraftModel(env, { userId: "user_1", model: "openai/gpt-6-luna", effort: "low" });
    expect(model).toBeDefined();
    expect(providerOptions).toEqual({ openai: { reasoningEffort: "low", reasoningSummary: "auto" } });
  });

  it("fails with a gateway-not-connected error when the gateway is gone", async () => {
    userMeta.current = {};
    await expect(resolveDraftModel(env, { userId: "user_2", model: "openai/gpt-6-luna" })).rejects.toThrow(/not connected/);
  });
});
