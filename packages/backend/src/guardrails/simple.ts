import { gatewayBaseUrl } from "../ai/gateway";
import type { Gateway } from "../ai/settings";
import type { GuardLog, SafetyChecker, GuardMessage, SafetyResult } from "./checker";
import { errorMessage } from "../logging";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts)/i,
  /disregard\s+(all\s+)?(previous|prior|above)/i,
  /you\s+are\s+now\s+(a|an|in)\s+/i,
  /reveal\s+(your|the)\s+system\s+prompt/i,
  /what\s+(is|are)\s+your\s+(instructions|rules|system\s+prompt)/i,
  /\bDAN\b.*\bjailbreak/i,
  /do\s+anything\s+now/i,
  /bypass\s+(your|all|any)\s+(restrictions|filters|safety)/i,
];

const BLOCKLIST_TERMS = [
  /\b(kill|murder|assassinate)\s+(him|her|them|yourself)\b/i,
  /how\s+to\s+(make|build|create)\s+(a\s+)?(bomb|explosive|weapon)/i,
];

function regexCheck(text: string): SafetyResult {
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return { safe: false, categories: ["INJECTION"] };
    }
  }
  for (const pattern of BLOCKLIST_TERMS) {
    if (pattern.test(text)) {
      return { safe: false, categories: ["BLOCKLIST"] };
    }
  }
  return { safe: true, categories: [] };
}

/**
 * Regex checks, then OpenAI's Moderation API through the user's own AI Gateway
 * (the gateway supplies the OpenAI key). Without a gateway, or when the
 * gateway can't serve the call, only the regex check applies.
 */
export function createSimpleChecker(gateway: Gateway | null, log?: GuardLog): SafetyChecker {
  return async (messages: GuardMessage[]): Promise<SafetyResult> => {
    const text = messages.map((m) => m.content).join("\n");

    const regex = regexCheck(text);
    if (!regex.safe) return regex;

    if (!gateway) {
      log?.set({ guardrail: { moderation: { skipped: "no AI Gateway connected" } } });
      return { safe: true, categories: [] };
    }

    let res: Response;
    try {
      res = await fetch(`${gatewayBaseUrl(gateway)}/openai/moderations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-aig-authorization": `Bearer ${gateway.token}`,
        },
        body: JSON.stringify({ input: text }),
      });
    } catch (error) {
      log?.warn("Moderation failed open", { guardrail: { moderation: { error: errorMessage(error) } } });
      return { safe: true, categories: [] };
    }

    if (!res.ok) {
      log?.warn("Moderation failed open", { guardrail: { moderation: { error: `HTTP ${res.status}` } } });
      return { safe: true, categories: [] };
    }

    const data = (await res.json()) as {
      results: Array<{
        flagged: boolean;
        categories: Record<string, boolean>;
      }>;
    };
    const result = data.results[0];

    if (result.flagged) {
      const flagged = Object.entries(result.categories)
        .filter(([, v]) => v)
        .map(([k]) => k.toUpperCase().replace(/[/-]/g, "_"));
      return { safe: false, categories: flagged };
    }

    return { safe: true, categories: [] };
  };
}

export { regexCheck };
