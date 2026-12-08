import type { AppEnv } from "../types";
import type { Gateway } from "../ai/settings";
import type { SafetyChecker } from "./checker";
import { createSimpleChecker } from "./simple";
import { createLocalChecker } from "./local";
import { createCloudChecker } from "./cloud";
import { createGuardrailMiddleware } from "./middleware";

export type { SafetyChecker, SafetyResult, GuardMessage } from "./checker";
export { createGuardrailMiddleware } from "./middleware";

type GuardrailTier = "simple" | "local" | "cloud" | "none";

/** `gateway` is the signed-in user's AI Gateway; the `simple` tier moderates through it. */
export function createGuardrailChecker(
  env: AppEnv["Bindings"],
  gateway: Gateway | null
): SafetyChecker | null {
  const tier = (env.GUARDRAIL_TIER ?? "none") as GuardrailTier;

  switch (tier) {
    case "simple":
      return createSimpleChecker(gateway);
    case "local":
      return createLocalChecker(env.OLLAMA_BASE_URL);
    case "cloud":
      return createCloudChecker(env.AI);
    case "none":
      return null;
  }
}

export function createGuardrails(env: AppEnv["Bindings"], gateway: Gateway | null) {
  const checker = createGuardrailChecker(env, gateway);
  if (!checker) return null;
  return createGuardrailMiddleware(checker);
}
