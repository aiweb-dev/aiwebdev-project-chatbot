import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearOllamaCache, discoverOllama, ollamaHostFor, OLLAMA_CACHE_TTL_MS } from "./ollama";
import type { AISettings } from "./settings";
import type { AppEnv } from "../types";

beforeEach(() => clearOllamaCache());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function fakeOllama(show: Record<string, unknown>, tags = Object.keys(show)) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.endsWith("/api/tags")) {
      return json({ models: tags.map((name) => ({ name, details: { parameter_size: "12B", quantization_level: "Q4_K_M" } })) });
    }
    const { model } = JSON.parse(String(init?.body));
    const entry = show[model];
    if (entry === "fail") return json({}, 500);
    return json({ capabilities: entry });
  }) as unknown as typeof fetch;
}

describe("discoverOllama", () => {
  it("reads tool support, thinking and details", async () => {
    const fetchImpl = fakeOllama({
      "qwen3:8b": ["completion", "tools", "thinking"],
      "llama3.2:3b": ["completion", "tools"],
      "gemma3:12b": ["completion"],
    });
    const models = await discoverOllama("http://host", { fetchImpl });
    const byName = Object.fromEntries(models.map((m) => [m.name, m]));
    expect(byName["qwen3:8b"]).toMatchObject({ id: "ollama/qwen3:8b", supportsTools: true, efforts: ["off", "high"], defaultEffort: "high" });
    expect(byName["llama3.2:3b"]).toMatchObject({ supportsTools: true, efforts: [] });
    expect(byName["gemma3:12b"]).toMatchObject({ supportsTools: false, efforts: [] });
    expect(byName["qwen3:8b"].details).toEqual({ parameterSize: "12B", quantization: "Q4_K_M" });
  });

  it("offers off and high to a thinking model whatever levels it reports", async () => {
    const fetchImpl = fakeOllama({ "gpt-oss:20b": ["completion", "tools", "thinking"] });
    expect((await discoverOllama("http://host", { fetchImpl }))[0].efforts).toEqual(["off", "high"]);
  });

  it("lists a model whose /api/show fails with tools off and no effort control", async () => {
    const models = await discoverOllama("http://host", { fetchImpl: fakeOllama({ "broken:1b": "fail" }) });
    expect(models[0]).toMatchObject({ name: "broken:1b", supportsTools: false, efforts: [] });
  });

  it("yields no models when the host is unreachable or times out", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const warnings: { message: string; context: unknown }[] = [];
    const log = { set: () => {}, warn: (message: string, context?: unknown) => void warnings.push({ message, context }) };
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await discoverOllama("http://down", { fetchImpl: down, log })).toEqual([]);
    expect(warnings).toEqual([{ message: "Ollama discovery failed", context: { ollama: { discoveryError: "fetch failed" } } }]);
    expect(warn).not.toHaveBeenCalled();
    const aborted = vi.fn(async (_u: unknown, init?: RequestInit) => {
      throw init?.signal?.reason ?? new Error("aborted");
    }) as unknown as typeof fetch;
    expect(await discoverOllama("http://slow", { fetchImpl: aborted })).toEqual([]);
    warn.mockRestore();
  });

  it("caches per host for 60 seconds", async () => {
    let clock = 0;
    const fetchImpl = fakeOllama({ "a:1b": ["tools"] });
    await discoverOllama("http://host", { fetchImpl, now: () => clock });
    const calls = (fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    clock = OLLAMA_CACHE_TTL_MS - 1;
    await discoverOllama("http://host", { fetchImpl, now: () => clock });
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls);
    clock = OLLAMA_CACHE_TTL_MS + 1;
    await discoverOllama("http://host", { fetchImpl, now: () => clock });
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(calls);
  });

  it("sends no credentials", async () => {
    const fetchImpl = fakeOllama({ "a:1b": [] });
    await discoverOllama("http://host", { fetchImpl });
    for (const [, init] of (fetchImpl as unknown as { mock: { calls: [unknown, RequestInit | undefined][] } }).mock.calls) {
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
    }
  });
});

describe("ollamaHostFor", () => {
  const settings = (ollamaHost: string | null): AISettings => ({ gateway: null, provider: null, model: null, ollamaHost, ollamaModel: null });
  const env = (vars: object) => vars as AppEnv["Bindings"];

  it("uses the saved host, without a trailing slash", () => {
    expect(ollamaHostFor(settings("https://tunnel.example/"), env({}))).toBe("https://tunnel.example");
  });

  it("falls back to OLLAMA_BASE_URL in development only", () => {
    expect(ollamaHostFor(settings(null), env({ ENVIRONMENT: "development" }))).toBe("http://localhost:11434");
    expect(ollamaHostFor(settings(null), env({ ENVIRONMENT: "development", OLLAMA_BASE_URL: "http://box:11434" }))).toBe("http://box:11434");
    expect(ollamaHostFor(settings(null), env({ ENVIRONMENT: "production", OLLAMA_BASE_URL: "http://box:11434" }))).toBeNull();
  });

  it("rejects non-http hosts", () => {
    expect(ollamaHostFor(settings("ftp://example.com"), env({}))).toBeNull();
    expect(ollamaHostFor(settings("not a url"), env({}))).toBeNull();
  });
});
