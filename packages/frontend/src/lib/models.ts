import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/auth";

export type Effort = "off" | "low" | "medium" | "high";
export type Provider = "openai" | "anthropic" | "workers-ai" | "ollama" | "gateway";

/** Mirrors GET /api/models (backend routes/models.ts). */
export type ModelInfo = {
  id: string;
  name: string;
  provider: Provider;
  source: "gateway" | "ollama";
  supportsTools: boolean;
  efforts: Effort[];
  defaultEffort: Effort | null;
  details: { parameterSize?: string; quantization?: string } | null;
};

export type ModelsResponse = {
  models: ModelInfo[];
  defaultModel: string | null;
  gatewayConnected: boolean;
  setupUrl: string | null;
};

// One request per page load, shared by every chat the user opens meanwhile.
let pending: Promise<ModelsResponse> | undefined;

function loadModels(): Promise<ModelsResponse> {
  pending ??= apiFetch("/api/models")
    .then((res) => (res.ok ? (res.json() as Promise<ModelsResponse>) : Promise.reject(new Error(`HTTP ${res.status}`))))
    .catch((error) => {
      pending = undefined; // let the next mount retry
      throw error;
    });
  return pending;
}

export type ModelsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: ModelsResponse };

export function useModels(): ModelsState {
  const [state, setState] = useState<ModelsState>({ status: "loading" });
  useEffect(() => {
    let live = true;
    loadModels().then(
      (data) => live && setState({ status: "ready", data }),
      () => live && setState({ status: "error" })
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** Group heading and order in the picker. */
export const MODEL_GROUPS: { provider: Provider; heading: string }[] = [
  { provider: "openai", heading: "OpenAI" },
  { provider: "anthropic", heading: "Anthropic" },
  { provider: "workers-ai", heading: "Workers AI" },
  { provider: "gateway", heading: "Other (via your gateway)" },
  { provider: "ollama", heading: "Local (Ollama)" },
];

/** models.dev logo ids; providers without one get no logo. */
export const LOGO_PROVIDER = {
  openai: "openai",
  anthropic: "anthropic",
  "workers-ai": "cloudflare-workers-ai",
} as const;
