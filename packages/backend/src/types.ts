import type { ForkableLogger } from "evlog";

export type AppEnv = {
  Bindings: {
    /** "development" under `pnpm dev` (set by the dev script); anything else counts as production */
    ENVIRONMENT?: string;
    LANGFUSE_PUBLIC_KEY: string;
    LANGFUSE_SECRET_KEY: string;
    /** Langfuse region host (default: https://us.cloud.langfuse.com) */
    LANGFUSE_BASE_URL?: string;
    /** Ollama base URL for the gemma4:12b model (default: http://localhost:11434) */
    OLLAMA_BASE_URL?: string;
    /** Clerk secret key of this deployment's instance (secret) */
    CLERK_SECRET_KEY: string;
    /** Clerk publishable key of the same instance (wrangler.jsonc vars; .dev.vars points it at the dev instance) */
    CLERK_PUBLISHABLE_KEY: string;
    /** The website's AI settings page, where users connect a gateway (wrangler.jsonc vars) */
    AI_SETTINGS_URL?: string;
    /** Development only: gateway for a user whose Clerk metadata has none (see ai/settings.ts) */
    AI_GATEWAY_ACCOUNT_ID?: string;
    AI_GATEWAY_ID?: string;
    AI_GATEWAY_TOKEN?: string;
    AI_MODEL?: string;
  };
  Variables: {
    /** The signed-in Clerk user (set by auth/clerk.ts) */
    userId: string;
    /** The request's log record (set by logging.ts `requestLogging`); add fields with `log.set` */
    log: ForkableLogger;
  };
};
