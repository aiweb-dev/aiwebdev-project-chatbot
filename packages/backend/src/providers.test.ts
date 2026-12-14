import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog, defaultModelId, FALLBACK_MODEL, listModels, resolveEffort } from "./providers";
import { clearOllamaCache } from "./ai/ollama";
import type { AISettings } from "./ai/settings";
import type { AppEnv } from "./types";

const gateway = { accountId: "a".repeat(32), gatewayId: "chat", token: "gw-token" };
const settings = (over: Partial<AISettings> = {}): AISettings => ({
  gateway,
  provider: "gateway",
  model: null,
  ollamaHost: null,
  ollamaModel: null,
  ...over,
});
const env = { ENVIRONMENT: "production" } as AppEnv["Bindings"];

afterEach(() => {
  vi.unstubAllGlobals();
  clearOllamaCache();
});

const find = async (id: string, s = settings()) => (await listModels(env, s)).find((m) => m.id === id)!;

describe("catalog", () => {
  it("includes the launch models", () => {
    expect(Object.keys(catalog)).toEqual(
      expect.arrayContaining(["openai/gpt-6-luna", "@cf/google/gemma-4-26b-a4b-it", "anthropic/claude-sonnet-5-5"])
    );
  });

  it("lists nothing hosted without a gateway", async () => {
    expect(await listModels(env, settings({ gateway: null }))).toEqual([]);
  });

  it("offers a model without a price, with unknown cost", async () => {
    const gemma = await find("@cf/google/gemma-4-26b-a4b-it");
    expect(gemma.price).toBeUndefined();
    expect(gemma.efforts).toEqual([]);
  });
});

describe("effort → provider options", () => {
  it("OpenAI: reasoningEffort of the same name, with a streamed reasoning summary", async () => {
    const luna = await find("openai/gpt-6-luna");
    expect(luna.options("low")).toEqual({ openai: { reasoningEffort: "low", reasoningSummary: "auto" } });
    expect(luna.options("high")).toEqual({ openai: { reasoningEffort: "high", reasoningSummary: "auto" } });
    expect(luna.sendReasoning).toBe(true);
  });

  it("Anthropic: summarized adaptive thinking with an effort", async () => {
    for (const id of ["anthropic/claude-sonnet-5-5", "anthropic/claude-haiku-5-5"]) {
      const model = await find(id);
      expect(model.options("medium")).toEqual({
        anthropic: { thinking: { type: "adaptive", display: "summarized" }, effort: "medium" },
      });
      expect(model.sendReasoning).toBe(true);
    }
  });

  it("Anthropic off: Sonnet 5.5 can't disable thinking, so it takes between_tools; Haiku 5.5 disables it", async () => {
    // Exact objects: between_tools takes no other field (display or effort is a 400).
    expect((await find("anthropic/claude-sonnet-5-5")).options("off")).toEqual({
      anthropic: { thinking: { type: "between_tools" } },
    });
    expect((await find("anthropic/claude-haiku-5-5")).options("off")).toEqual({
      anthropic: { thinking: { type: "disabled" } },
    });
  });

  it("Workers AI Gemma: no reasoning settings", async () => {
    expect((await find("@cf/google/gemma-4-26b-a4b-it")).options("high")).toBeUndefined();
  });

  it("uses each model's default when none is requested, and rejects unsupported levels", async () => {
    const luna = await find("openai/gpt-6-luna");
    expect(resolveEffort(luna, undefined)).toEqual({ effort: "medium" });
    expect(resolveEffort(luna, "high")).toEqual({ effort: "high" });
    expect(resolveEffort(luna, "off")).toHaveProperty("error");
    const gemma = await find("@cf/google/gemma-4-26b-a4b-it");
    expect(resolveEffort(gemma, undefined)).toEqual({ effort: undefined });
    expect(resolveEffort(gemma, "low")).toHaveProperty("error");
  });
});

describe("the user's saved model", () => {
  it("is offered when uncatalogued: tools on, no efforts, unknown price, gateway telemetry", async () => {
    const model = await find("groq/llama-4-scout", settings({ model: "groq/llama-4-scout" }));
    expect(model).toMatchObject({ supportsTools: true, efforts: [], price: undefined, telemetryId: "gateway-chat" });
    expect(model.options("high")).toBeUndefined();
  });

  it("isn't duplicated when it's in the catalog", async () => {
    const all = await listModels(env, settings({ model: "openai/gpt-6-luna" }));
    expect(all.filter((m) => m.id === "openai/gpt-6-luna")).toHaveLength(1);
  });
});

describe("ollama models", () => {
  it("are listed from the user's host and map effort to think", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("/api/tags")
          ? new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }))
          : new Response(JSON.stringify({ capabilities: ["tools", "thinking"] }))
      )
    );
    const s = settings({ gateway: null, ollamaHost: "https://tunnel.example" });
    const qwen = await find("ollama/qwen3:8b", s);
    expect(qwen).toMatchObject({ source: "ollama", telemetryId: "ollama-chat", supportsTools: true });
    expect(qwen.options("off")).toEqual({ ollama: { think: false } });
    expect(qwen.options("high")).toEqual({ ollama: { think: true } });
  });
});

describe("defaultModelId", () => {
  const ollamaAvailable = [{ id: "ollama/qwen3:8b" }] as Parameters<typeof defaultModelId>[1];

  it("uses the Ollama model when Ollama is active and the host lists it", () => {
    expect(defaultModelId(settings({ provider: "ollama", ollamaModel: "qwen3:8b" }), ollamaAvailable)).toBe("ollama/qwen3:8b");
  });

  it("falls back to the saved gateway model when the Ollama model isn't available", () => {
    expect(defaultModelId(settings({ provider: "ollama", ollamaModel: "gone:1b", model: "openai/gpt-6-luna" }), ollamaAvailable)).toBe(
      "openai/gpt-6-luna"
    );
  });

  it("uses the saved gateway model", () => {
    expect(defaultModelId(settings({ model: "anthropic/claude-sonnet-5-5" }), [])).toBe("anthropic/claude-sonnet-5-5");
  });

  it("uses the Workers AI Gemma model when nothing is saved", () => {
    expect(defaultModelId(settings(), [])).toBe(FALLBACK_MODEL);
  });
});
