import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger, initLogger } from "evlog";
import { errorMessage, loggerOptions, MAX_ERROR_CHARS } from "./logging";

/** Writes one record under the given environment and returns what reached the console. */
function emit(env: { ENVIRONMENT?: string }, fields: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push(String(line)));
  }
  initLogger(loggerOptions(env));
  const log = createLogger({});
  log.set(fields);
  log.emit();
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("loggerOptions", () => {
  it("production: JSON, redaction on, service and environment set", () => {
    const options = loggerOptions({ ENVIRONMENT: "production" });
    expect(options.pretty).toBe(false);
    expect(options.redact).toBeTruthy();
    expect(options.env).toEqual({ service: "chatbot", environment: "production" });
  });

  it("development: pretty, no redaction", () => {
    const options = loggerOptions({ ENVIRONMENT: "development" });
    expect(options.pretty).toBe(true);
    expect(options.redact).toBe(false);
  });

  it("writes single-line JSON with redaction even when NODE_ENV is unset", () => {
    vi.stubEnv("NODE_ENV", undefined);
    const lines = emit({ ENVIRONMENT: "production" }, { note: "mail alice@example.com" });
    expect(lines).toHaveLength(1);
    expect(lines[0].includes("\n")).toBe(false);
    const record = JSON.parse(lines[0]);
    expect(record.service).toBe("chatbot");
    expect(record.environment).toBe("production");
    expect(lines[0]).not.toContain("alice@example.com");
  });
});

describe("errorMessage", () => {
  it("caps long messages and drops the stack", () => {
    const out = errorMessage(new Error("x".repeat(MAX_ERROR_CHARS + 50)));
    expect(out.length).toBe(MAX_ERROR_CHARS + 1);
    expect(errorMessage("plain")).toBe("plain");
  });
});

describe("secrets never logged (production options)", () => {
  const gatewayToken = "cfut_9aB3xK2mQ7vL1pR5tY8wZ0dF4hJ6nC";
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.c2lnbmF0dXJlLXZhbHVl";
  const openaiKey = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";

  it("masks token shapes, bearer values, JWTs and emails wherever they appear", () => {
    const [line] = emit(
      { ENVIRONMENT: "production" },
      {
        gateway: { token: gatewayToken },
        error: `gateway refused Bearer ${gatewayToken} for alice@example.com`,
        headers: { authorization: `Bearer ${gatewayToken}`, "cf-aig-authorization": `Bearer ${gatewayToken}`, cookie: "__session=abc" },
        session: jwt,
        note: `upstream said: ${jwt}`,
        vendor: `key ${openaiKey} rejected`,
      }
    );
    for (const secret of [gatewayToken, jwt, openaiKey, "alice@example.com", "__session=abc"]) {
      expect(line).not.toContain(secret);
    }
    expect(JSON.parse(line).gateway.token).not.toBe(gatewayToken);
  });
});
