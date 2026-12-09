import type { ForkableLogger } from "evlog";
import type { Sandbox } from "@cloudflare/sandbox";
import type { BugReportParams } from "./workflows/bug-report";

export type AppEnv = {
  Bindings: {
    /** "development" under `pnpm dev` (set by the dev script); anything else counts as production */
    ENVIRONMENT?: string;
    LANGFUSE_PUBLIC_KEY: string;
    LANGFUSE_SECRET_KEY: string;
    /** Langfuse region host (default: https://us.cloud.langfuse.com) */
    LANGFUSE_BASE_URL?: string;
    /** MCP client implementation: "raw" (default, Workers-compatible) or "ai-sdk" (Node only) */
    MCP_IMPL?: "raw" | "ai-sdk";
    /** Sandbox provider: "e2b", "cloudflare", or omit for stub */
    SANDBOX_PROVIDER?: "e2b" | "cloudflare";
    /** E2B API key — required when SANDBOX_PROVIDER=e2b */
    E2B_API_KEY?: string;
    /** Cloudflare Sandbox DO binding — required when SANDBOX_PROVIDER=cloudflare */
    SANDBOX?: DurableObjectNamespace<Sandbox>;
    /** Guardrail tier: "simple" (regex+OpenAI), "local" (Ollama Llama Guard), "cloud" (CF Workers AI), "none" */
    GUARDRAIL_TIER?: "simple" | "local" | "cloud" | "none";
    /** Ollama base URL for local guardrails (default: http://localhost:11434) */
    OLLAMA_BASE_URL?: string;
    /** Bug-report workflow (workflows/bug-report.ts) */
    BUG_REPORT: Workflow<BugReportParams>;
    /** D1: bug_reports progress, saved chats, issue-tracker tokens (migrations/) */
    DB: D1Database;
    /** How long a bug report waits for approval (default "24 hours"; shorten in .dev.vars to test expiry) */
    BUG_REPORT_APPROVAL_TIMEOUT?: string;
    /** Local fault injection: "fail-after-file" fails the first filing attempt after the issue exists */
    BUG_REPORT_CHAOS?: string;
    /** CF Workers AI binding — required for cloud guardrail tier */
    AI: Ai;
    /** Issue-tracker MCP endpoint: the hosted tracker in wrangler.jsonc vars; `pnpm dev` passes localhost:8787 */
    ISSUE_TRACKER_URL?: string;
    /** Issue-tracker persona for local dev tokens: user-alice (admin), user-bob (member, default), user-carol (viewer) */
    ISSUE_TRACKER_PERSONA?: string;
    /** Issue-tracker auth: "oauth" (per-user login; default when deployed) or "dev-token" (default locally) */
    ISSUE_TRACKER_AUTH?: string;
    /** 32 random bytes, base64: encrypts stored OAuth tokens and the login cookie (secret) */
    TOKEN_ENCRYPTION_KEY?: string;
    /** This app's public origin, for OAuth redirect and client metadata URLs (wrangler.jsonc vars; `pnpm dev` passes localhost:5173) */
    APP_URL?: string;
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
