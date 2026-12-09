import type { LanguageModel, streamText } from "ai";
import { createOllama } from "ollama-ai-provider-v2";
import { gatewayModel } from "./ai/gateway";
import { modelName, resolveAISettings } from "./ai/settings";
import type { RecordLog } from "./logging";
import { discoverOllama, ollamaHostFor, type OllamaModel } from "./ai/ollama";
import type { AISettings } from "./ai/settings";
import type { Effort } from "./ai/types";
import type { AppEnv } from "./types";
import type { Price } from "./usage";

type ProviderOptions = Parameters<typeof streamText>[0]["providerOptions"];

export type Provider = "openai" | "anthropic" | "workers-ai" | "ollama" | "gateway";

/** What a chat request needs to know about one model (design D4). */
export type ResolvedModel = {
  id: string;
  name: string;
  provider: Provider;
  source: "gateway" | "ollama";
  supportsTools: boolean;
  efforts: Effort[];
  defaultEffort?: Effort;
  sendReasoning: boolean;
  /** USD per 1M tokens; omitted means the cost is unknown, never free. */
  price?: Price;
  telemetryId: string;
  details?: { parameterSize?: string; quantization?: string };
  /** Provider options for an effort level (undefined: the model has no effort control). */
  options(effort?: Effort): ProviderOptions;
  create(): LanguageModel;
};

type CatalogEntry = {
  name: string;
  provider: "openai" | "anthropic" | "workers-ai";
  supportsTools: boolean;
  efforts: Effort[];
  defaultEffort?: Effort;
  options?(effort: Effort): ProviderOptions;
  sendReasoning?: boolean;
  price?: Price;
};

/** The default model for a user with nothing saved. */
export const FALLBACK_MODEL = "@cf/google/gemma-4-26b-a4b-it";

/**
 * Anthropic effort levels. Thinking on asks for a summarized trace: Claude 5.x
 * defaults to `display: "omitted"`, which streams thinking with empty text.
 * How to turn thinking off differs by model: Sonnet 5.5 can't disable it and
 * takes `between_tools` (no other field, no effort); Haiku 5.5 takes
 * `disabled` at its default effort.
 */
const anthropicEffort =
  (off: "disabled" | "between_tools") =>
  (effort: Effort): ProviderOptions =>
    effort === "off"
      ? { anthropic: { thinking: { type: off } } }
      : { anthropic: { thinking: { type: "adaptive", display: "summarized" }, effort } };

/** To add a hosted model, add an entry here. */
export const catalog: Record<string, CatalogEntry> = {
  "openai/gpt-6-luna": {
    name: "GPT-6 Luna",
    provider: "openai",
    supportsTools: true,
    // Reasoning is streamed as OpenAI's reasoning summary; reasoning tokens are billed as output.
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    options: (effort) => ({
      openai: { reasoningEffort: effort === "off" ? "none" : effort, reasoningSummary: "auto" },
    }),
    sendReasoning: true,
    // https://developers.openai.com/api/docs/models/gpt-6-luna (standard tier,
    // prompts up to 272K tokens; longer ones cost more and aren't modeled)
    price: { input: 0.1, cachedInput: 0.01, cacheWrite: 0.125, output: 0.5 },
  },
  "@cf/google/gemma-4-26b-a4b-it": {
    name: "Gemma 4 26B",
    provider: "workers-ai",
    supportsTools: true,
    efforts: [],
  },
  // Workers AI churns models (some answer 410 once deprecated), so these two
  // were each checked through a gateway with tools; any other `@cf/` id can be
  // typed in (Llama 3.3 70B answers, but calls tools for trivial questions and
  // then says nothing, so it isn't listed).
  "@cf/meta/llama-4-scout-17b-16e-instruct": { name: "Llama 4 Scout 17B", provider: "workers-ai", supportsTools: true, efforts: [] },
  "@cf/mistralai/mistral-small-3.1-24b-instruct": { name: "Mistral Small 3.1 24B", provider: "workers-ai", supportsTools: true, efforts: [] },
  "anthropic/claude-sonnet-5-5": {
    name: "Claude Sonnet 5.5",
    provider: "anthropic",
    supportsTools: true,
    efforts: ["off", "low", "medium", "high"],
    defaultEffort: "medium",
    options: anthropicEffort("between_tools"),
    sendReasoning: true,
  },
  "anthropic/claude-haiku-5-5": {
    name: "Claude Haiku 5.5",
    provider: "anthropic",
    supportsTools: true,
    efforts: ["off", "low", "medium", "high"],
    defaultEffort: "off",
    options: anthropicEffort("disabled"),
    sendReasoning: true,
  },
};

const TELEMETRY_IDS: Record<Provider, string> = {
  openai: "openai-chat",
  anthropic: "anthropic-chat",
  "workers-ai": "workers-ai-chat",
  ollama: "ollama-chat",
  gateway: "gateway-chat",
};

function providerOf(modelId: string): Provider {
  if (modelId.startsWith("openai/")) return "openai";
  if (modelId.startsWith("anthropic/")) return "anthropic";
  if (modelId.startsWith("@cf/")) return "workers-ai";
  return "gateway";
}

function gatewayResolved(settings: AISettings, id: string, entry?: CatalogEntry): ResolvedModel {
  const provider = entry?.provider ?? providerOf(id);
  return {
    id,
    name: entry?.name ?? id,
    provider,
    source: "gateway",
    // An uncatalogued saved model gets tools, no effort control and an unknown price.
    supportsTools: entry?.supportsTools ?? true,
    efforts: entry?.efforts ?? [],
    defaultEffort: entry?.defaultEffort,
    sendReasoning: entry?.sendReasoning ?? false,
    price: entry?.price,
    telemetryId: TELEMETRY_IDS[provider],
    options: (effort) => (effort && entry?.options ? entry.options(effort) : undefined),
    create: () => gatewayModel(settings.gateway!, id),
  };
}

function ollamaResolved(host: string, model: OllamaModel): ResolvedModel {
  return {
    id: model.id,
    name: model.name,
    provider: "ollama",
    source: "ollama",
    supportsTools: model.supportsTools,
    efforts: model.efforts,
    defaultEffort: model.defaultEffort,
    sendReasoning: model.efforts.length > 0,
    telemetryId: TELEMETRY_IDS.ollama,
    details: model.details,
    // The Ollama provider only switches thinking on or off.
    options: (effort) => (effort && model.efforts.length ? { ollama: { think: effort !== "off" } } : undefined),
    create: () => createOllama({ baseURL: `${host}/api` })(model.name),
  };
}

/** Everything the user can chat with: the gateway catalog (plus their saved model) and their Ollama models. */
export async function listModels(env: AppEnv["Bindings"], settings: AISettings, log?: RecordLog): Promise<ResolvedModel[]> {
  const models: ResolvedModel[] = [];
  if (settings.gateway) {
    for (const [id, entry] of Object.entries(catalog)) models.push(gatewayResolved(settings, id, entry));
    if (settings.model && !Object.hasOwn(catalog, settings.model)) models.push(gatewayResolved(settings, settings.model));
  }
  const host = ollamaHostFor(settings, env);
  if (host) models.push(...(await discoverOllama(host, { log })).map((m) => ollamaResolved(host, m)));
  return models;
}

/**
 * A model the user typed in that isn't listed: any well-formed id goes through
 * their own gateway (which decides whether it exists), with tools on, no effort
 * control and an unknown price, like an uncatalogued saved model.
 */
export function customModel(settings: AISettings, id: string): ResolvedModel | null {
  return settings.gateway && modelName.safeParse(id).success ? gatewayResolved(settings, id) : null;
}

/**
 * The model a request without `model` uses: the user's Ollama model when Ollama
 * is their active backend and it's available, else their saved gateway model,
 * else the Workers AI default.
 */
export function defaultModelId(settings: AISettings, available: ResolvedModel[]): string {
  if (settings.provider === "ollama" && settings.ollamaModel) {
    const id = `ollama/${settings.ollamaModel}`;
    if (available.some((m) => m.id === id)) return id;
  }
  return settings.model ?? FALLBACK_MODEL;
}

/** The effort to call a model with: the request's if the model offers it, else its default. */
export function resolveEffort(
  model: Pick<ResolvedModel, "efforts" | "defaultEffort">,
  requested: Effort | undefined
): { effort: Effort | undefined } | { error: string } {
  if (requested === undefined) return { effort: model.defaultEffort };
  return model.efforts.includes(requested)
    ? { effort: requested }
    : { error: `This model doesn't support the "${requested}" effort level.` };
}

/** The user's settings, their available models and the id a request without `model` uses. */
export async function loadUserModels(env: AppEnv["Bindings"], userId: string, log?: RecordLog) {
  const settings = await resolveAISettings(env, userId);
  const models = await listModels(env, settings, log);
  const preferred = defaultModelId(settings, models);
  // An Ollama-only user has no gateway, so the Workers AI fallback isn't available to them.
  const defaultModel = models.some((m) => m.id === preferred) ? preferred : (models[0]?.id ?? null);
  return { settings, models, defaultModel };
}
