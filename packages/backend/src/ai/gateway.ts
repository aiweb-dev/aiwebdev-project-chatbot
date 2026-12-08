import type { LanguageModel } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { Gateway } from "./settings";

export const gatewayBaseUrl = ({ accountId, gatewayId }: Gateway) =>
  `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}`;

/**
 * Vendor SDKs insist on sending their own key header. The gateway supplies the
 * vendor key (stored key or Unified Billing), so that header is removed and
 * only the gateway token authenticates the call.
 */
function withoutHeader(name: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.delete(name);
    return fetch(input, { ...init, headers });
  };
}

/**
 * The model for `modelId` through the user's gateway (design D3). Known
 * vendors use their own endpoint, so native options (reasoning effort,
 * thinking) keep working; anything else uses the provider-neutral route.
 */
export function gatewayModel(gateway: Gateway, modelId: string): LanguageModel {
  const base = gatewayBaseUrl(gateway);
  const headers = { "cf-aig-authorization": `Bearer ${gateway.token}` };

  if (modelId.startsWith("openai/")) {
    return createOpenAI({ baseURL: `${base}/openai`, apiKey: "unused", headers, fetch: withoutHeader("authorization") })(
      modelId.slice("openai/".length)
    );
  }
  if (modelId.startsWith("anthropic/")) {
    return createAnthropic({ baseURL: `${base}/anthropic/v1`, apiKey: "unused", headers, fetch: withoutHeader("x-api-key") })(
      modelId.slice("anthropic/".length)
    );
  }
  if (modelId.startsWith("@cf/")) {
    return createOpenAICompatible({ name: "workers-ai", baseURL: `${base}/workers-ai/v1`, headers })(modelId);
  }
  return createOpenAICompatible({ name: "gateway", baseURL: `${base}/compat`, headers })(modelId);
}

/** Which of the gateway's own failures a model call hit. */
export type GatewayFailure = "auth" | "not_found" | "other";

export type MappedGatewayError = { kind: GatewayFailure; message: string };

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ??
    (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
};

/**
 * The one place gateway errors become user-facing text. It builds new messages
 * and removes the token from anything it passes on, so request headers never
 * reach a response, a stream or a log.
 */
export function mapGatewayError(
  error: unknown,
  { token, settingsUrl }: { token?: string; settingsUrl?: string }
): MappedGatewayError {
  const status = statusOf(error);
  const where = settingsUrl ? ` Open your profile at ${settingsUrl}, then AI settings.` : "";
  if (status === 401 || status === 403) {
    return { kind: "auth", message: `Your AI Gateway rejected the request. Reconnect it in your AI settings.${where}` };
  }
  if (status === 404) {
    return {
      kind: "not_found",
      message: "The AI Gateway or model wasn't found. Check the account, gateway and model in your AI settings.",
    };
  }
  let message = error instanceof Error ? error.message : "The model call failed.";
  if (token) message = message.split(token).join("[redacted]");
  return { kind: "other", message };
}
