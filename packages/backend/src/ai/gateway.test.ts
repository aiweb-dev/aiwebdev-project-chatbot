import { afterEach, describe, expect, it, vi } from "vitest";
import { gatewayModel, mapGatewayError } from "./gateway";

const gateway = { accountId: "a".repeat(32), gatewayId: "chat", token: "gw-secret-token" };
const base = `https://gateway.ai.cloudflare.com/v1/${gateway.accountId}/chat`;

afterEach(() => vi.unstubAllGlobals());

async function request(modelId: string) {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetchMock);
  const model = gatewayModel(gateway, modelId) as unknown as { doGenerate: (o: unknown) => Promise<unknown> };
  await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }).catch(() => {});
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { url: String(url), headers: new Headers(init.headers) };
}

describe("gatewayModel", () => {
  it("sends OpenAI calls to the gateway's OpenAI endpoint with only the gateway token", async () => {
    const { url, headers } = await request("openai/gpt-6-luna");
    expect(url.startsWith(`${base}/openai/`)).toBe(true);
    expect(headers.get("cf-aig-authorization")).toBe(`Bearer ${gateway.token}`);
    expect(headers.get("authorization")).toBeNull();
  });

  it("sends Anthropic calls to the gateway's Anthropic endpoint without x-api-key", async () => {
    const { url, headers } = await request("anthropic/claude-haiku-5-5");
    expect(url.startsWith(`${base}/anthropic/v1/`)).toBe(true);
    expect(headers.get("cf-aig-authorization")).toBe(`Bearer ${gateway.token}`);
    expect(headers.get("x-api-key")).toBeNull();
  });

  it("sends Workers AI models to the workers-ai endpoint", async () => {
    const { url, headers } = await request("@cf/google/gemma-4-26b-a4b-it");
    expect(url.startsWith(`${base}/workers-ai/v1/`)).toBe(true);
    expect(headers.get("cf-aig-authorization")).toBe(`Bearer ${gateway.token}`);
  });

  it("sends other providers through the provider-neutral route, id as typed", async () => {
    const { url, headers } = await request("mistral/mistral-large");
    expect(url.startsWith(`${base}/compat/`)).toBe(true);
    expect(headers.get("authorization")).toBeNull();
  });
});

describe("mapGatewayError", () => {
  const opts = { token: gateway.token, settingsUrl: "https://ai-web.dev" };

  it("maps 401 and 403 to a reconnect message with the settings URL", () => {
    for (const statusCode of [401, 403]) {
      const mapped = mapGatewayError({ statusCode }, opts);
      expect(mapped.kind).toBe("auth");
      expect(mapped.message).toContain("https://ai-web.dev");
    }
  });

  it("maps 404 to a not-found message", () => {
    expect(mapGatewayError({ statusCode: 404 }, opts).kind).toBe("not_found");
  });

  it("passes other messages through", () => {
    expect(mapGatewayError(new Error("rate limited"), opts)).toEqual({ kind: "other", message: "rate limited" });
  });

  it("never contains the token", () => {
    const leaky = Object.assign(new Error(`failed with Bearer ${gateway.token} in headers`), { statusCode: 500 });
    const all = [mapGatewayError(leaky, opts), mapGatewayError({ statusCode: 401 }, opts), mapGatewayError({ statusCode: 404 }, opts)];
    for (const mapped of all) expect(JSON.stringify(mapped)).not.toContain(gateway.token);
  });
});
