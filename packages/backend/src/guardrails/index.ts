import type { AppEnv } from "../types";
import type { Gateway } from "../ai/settings";
import type { GuardLog, SafetyChecker } from "./checker";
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
  gateway: Gateway | null,
  log?: GuardLog
): SafetyChecker | null {
  const tier = (env.GUARDRAIL_TIER ?? "none") as GuardrailTier;

  switch (tier) {
    case "simple":
      return createSimpleChecker(gateway, log);
    case "local":
      return createLocalChecker(env.OLLAMA_BASE_URL, log);
    case "cloud":
      return createCloudChecker(env.AI);
    case "none":
      return null;
  }
}

/** `log` is the request's record: it gets the tier, blocks (with categories) and fail-open events. */
export function createGuardrails(env: AppEnv["Bindings"], gateway: Gateway | null, log?: GuardLog) {
  const checker = createGuardrailChecker(env, gateway, log);
  if (!checker) return null;
  log?.set({ guardrail: { tier: env.GUARDRAIL_TIER ?? "none" } });
  return createGuardrailMiddleware(checker, log);
}
