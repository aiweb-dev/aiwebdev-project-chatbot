import type { AppEnv } from "../types";
import type { AISettings } from "./settings";
import type { Effort } from "./types";
import { errorMessage, type RecordLog } from "../logging";

export type OllamaModel = {
  /** `ollama/<name>` */
  id: string;
  name: string;
  supportsTools: boolean;
  /** `off` and `high` for thinking models: the provider only switches thinking on or off */
  efforts: Effort[];
  defaultEffort?: Effort;
  details: { parameterSize?: string; quantization?: string };
};

export const OLLAMA_TIMEOUT_MS = 3_000;
export const OLLAMA_CACHE_TTL_MS = 60_000;
const DEFAULT_OLLAMA_URL = "http://localhost:11434";

/**
 * The user's saved host. In local development only, a user without one falls
 * back to OLLAMA_BASE_URL. Only http(s) hosts are ever contacted.
 */
export function ollamaHostFor(settings: AISettings, env: AppEnv["Bindings"]): string | null {
  const host =
    settings.ollamaHost ?? (env.ENVIRONMENT === "development" ? (env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_URL) : null);
  if (!host) return null;
  try {
    const url = new URL(host);
    return url.protocol === "http:" || url.protocol === "https:" ? host.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

type Tag = { name?: string; details?: { parameter_size?: string; quantization_level?: string } };
type Show = { capabilities?: string[] };

const cache = new Map<string, { models: OllamaModel[]; expires: number }>();
export const clearOllamaCache = () => cache.clear();

/**
 * Lists the host's models with what each can do. An unreachable host yields no
 * models rather than an error; a model whose /api/show fails is listed with
 * tools off and no effort control. No credentials are sent.
 */
export async function discoverOllama(
  host: string,
  { fetchImpl = fetch, now = Date.now, log }: { fetchImpl?: typeof fetch; now?: () => number; log?: RecordLog } = {}
): Promise<OllamaModel[]> {
  const hit = cache.get(host);
  if (hit && hit.expires > now()) return hit.models;

  const signal = AbortSignal.timeout(OLLAMA_TIMEOUT_MS);
  let models: OllamaModel[] = [];
  try {
    const tagsRes = await fetchImpl(`${host}/api/tags`, { signal });
    if (!tagsRes.ok) throw new Error(`HTTP ${tagsRes.status}`);
    const { models: tags = [] } = (await tagsRes.json()) as { models?: Tag[] };

    models = await Promise.all(
      tags
        .filter((tag): tag is Tag & { name: string } => typeof tag.name === "string")
        .map(async (tag): Promise<OllamaModel> => {
          let capabilities: string[] | null = null;
          try {
            const res = await fetchImpl(`${host}/api/show`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ model: tag.name }),
              signal,
            });
            if (res.ok) capabilities = ((await res.json()) as Show).capabilities ?? [];
          } catch {
            // listed with tools off and no effort control
          }
          const thinks = capabilities?.includes("thinking") ?? false;
          return {
            id: `ollama/${tag.name}`,
            name: tag.name,
            supportsTools: capabilities?.includes("tools") ?? false,
            efforts: thinks ? ["off", "high"] : [],
            defaultEffort: thinks ? "high" : undefined,
            details: { parameterSize: tag.details?.parameter_size, quantization: tag.details?.quantization_level },
          };
        })
    );
  } catch (error) {
    log?.warn("Ollama discovery failed", { ollama: { discoveryError: errorMessage(error) } });
    models = [];
  }
  cache.set(host, { models, expires: now() + OLLAMA_CACHE_TTL_MS });
  return models;
}
