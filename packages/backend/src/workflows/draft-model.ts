import { NonRetryableError } from "cloudflare:workflows";
import { resolveAISettings } from "../ai/settings";
import type { Effort } from "../ai/types";
import { listModels } from "../providers";
import type { AppEnv } from "../types";

/**
 * The draft step's model: the one the conversation was using, called through
 * the starting user's own gateway or Ollama host. Credentials are read here,
 * inside the step, so they never sit in the run's params or step outputs.
 */
export async function resolveDraftModel(
  env: AppEnv["Bindings"],
  { userId, model, effort }: { userId: string; model: string; effort?: Effort }
) {
  const settings = await resolveAISettings(env, userId);
  const resolved = (await listModels(env, settings)).find((m) => m.id === model);
  if (!resolved) {
    // Retrying can't help: the user's gateway isn't connected or doesn't offer this model.
    throw new NonRetryableError(
      settings.gateway
        ? `The model ${model} isn't available on your AI Gateway or Ollama host.`
        : "Your AI Gateway is not connected, so the bug report can't be drafted. Reconnect it in your AI settings."
    );
  }
  return { model: resolved.create(), providerOptions: resolved.options(effort), telemetryId: resolved.telemetryId };
}
