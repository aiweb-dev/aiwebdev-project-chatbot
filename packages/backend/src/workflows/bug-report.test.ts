import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The workflow module imports workerd-only modules; stub them for unit tests.
vi.mock("cloudflare:workers", () => ({ WorkflowEntrypoint: class {} }));
vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class extends Error {} }));

const calls = vi.hoisted(() => ({
  failDraftTimes: 0,
  order: [] as string[],
  draftArgs: [] as Record<string, unknown>[],
  flush: async () => {},
}));
vi.mock("../telemetry", () => ({
  initTelemetry: () => void calls.order.push("init"),
  flushTelemetry: () => {
    calls.order.push("flush-start");
    return calls.flush().then(() => void calls.order.push("flush-end"));
  },
}));
vi.mock("./progress", () => ({ recordProgress: async () => {} }));
vi.mock("./draft-model", () => ({
  resolveDraftModel: async () => ({ model: {}, providerOptions: undefined, telemetryId: "openai-chat" }),
}));
vi.mock("./bug-draft", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bug-draft")>()),
  draftBugReport: async (args: Record<string, unknown>) => {
    calls.order.push("draft");
    calls.draftArgs.push(args);
    if (calls.failDraftTimes-- > 0) throw new Error("model returned off-schema output");
    return { title: "A drafted title", summary: "A drafted summary.", stepsToReproduce: ["x"], severity: "low", component: "c" };
  },
}));

const { rankDuplicates, BugReportWorkflow } = await import("./bug-report");

describe("rankDuplicates", () => {
  const issues = [
    { id: "a", title: "Token refresh fails after 7 days", status: "open" },
    { id: "b", title: "Add dark mode to the login page", status: "backlog" },
    { id: "c", title: "Refresh token rotation breaks login", status: "closed" },
    { id: "d", title: "Token refresh returns 401 instead of redirecting", status: "in_progress" },
  ];

  it("finds open issues sharing title words, best first", () => {
    const dupes = rankDuplicates("Token refresh returns 401 after expiry", issues);
    expect(dupes.map((d) => d.id)).toEqual(["d", "a"]);
  });

  it("ignores closed issues and unrelated titles", () => {
    expect(rankDuplicates("Dark login page flickers", issues).map((d) => d.id)).toEqual(["b"]);
    expect(rankDuplicates("Refresh token rotation breaks login", issues).map((d) => d.id)).not.toContain("c");
  });

  it("de-duplicates candidates returned by several searches", () => {
    expect(rankDuplicates("Token refresh fails", [...issues, ...issues])).toHaveLength(2);
  });
});

describe("draft step tracing", () => {
  /** Runs the workflow until its draft step has returned, with a step.do that just calls the callback. */
  async function runToDraft(chatId?: string) {
    calls.order.length = 0;
    calls.draftArgs.length = 0;
    const wf = new (BugReportWorkflow as unknown as new () => { env: unknown; run: (e: unknown, s: unknown) => Promise<unknown> })();
    wf.env = { DB: {}, ENVIRONMENT: "production" };
    const stop = new Error("stop after draft");
    const step = {
      do: async (name: string, a: unknown, b?: (ctx: { attempt: number }) => Promise<unknown>) => {
        if (name === "dedupe") throw stop;
        const fn = b ?? (a as (ctx: { attempt: number }) => Promise<unknown>);
        // Retries like the runtime does: up to 3 attempts.
        for (let attempt = 1; ; attempt++) {
          try {
            return await fn({ attempt });
          } catch (error) {
            if (attempt >= 3) throw error;
          }
        }
      },
    };
    await wf
      .run({ instanceId: "run-1", payload: { log: "boom", userId: "user_1", model: "openai/gpt-6-luna", effort: "low", chatId } }, step)
      .catch((e) => {
        if (e !== stop) throw e;
      });
  }

  it("traces the draft with the user and the originating chat as session", async () => {
    await runToDraft("chat-9");
    expect(calls.draftArgs[0].runtimeContext).toEqual({
      userId: "user_1",
      model: "openai/gpt-6-luna",
      sessionId: "chat-9",
      effort: "low",
    });
    expect(calls.draftArgs[0].telemetry).toMatchObject({ functionId: "openai-chat" });
  });

  it("leaves the session off when the run didn't come from a saved chat", async () => {
    await runToDraft();
    expect(calls.draftArgs[0].runtimeContext).not.toHaveProperty("sessionId");
  });

  it("awaits the flush inside the step, after the draft", async () => {
    let release!: () => void;
    calls.flush = () => new Promise<void>((r) => (release = r));
    const run = runToDraft("chat-9");
    await vi.waitFor(() => expect(calls.order).toContain("flush-start"));
    expect(calls.order).toEqual(["init", "draft", "flush-start"]); // step hasn't returned yet
    release();
    await run;
    expect(calls.order.slice(-1)).toEqual(["flush-end"]);
    calls.flush = async () => {};
  });

  it("keeps going after the flush (a rejected export is swallowed by flushTelemetry, see telemetry.test.ts)", async () => {
    await runToDraft("chat-9");
    expect(calls.order).toEqual(["init", "draft", "flush-start", "flush-end"]);
  });
});

describe("step records", () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    calls.failDraftTimes = 0;
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push(String(line)));
    }
  });
  afterEach(() => vi.restoreAllMocks());

  async function run(chatId?: string) {
    const wf = new (BugReportWorkflow as unknown as new () => { env: unknown; run: (e: unknown, s: unknown) => Promise<unknown> })();
    wf.env = { DB: {}, ENVIRONMENT: "production" };
    const stop = new Error("stop after draft");
    const step = {
      do: async (name: string, a: unknown, b?: (ctx: { attempt: number }) => Promise<unknown>) => {
        if (name === "dedupe") throw stop;
        const fn = b ?? (a as (ctx: { attempt: number }) => Promise<unknown>);
        for (let attempt = 1; ; attempt++) {
          try {
            return await fn({ attempt });
          } catch (error) {
            if (attempt >= 3) throw error;
          }
        }
      },
    };
    await wf
      .run(
        { instanceId: "run-7", payload: { log: "SECRET-LOG-TEXT password=hunter2", note: "PRIVATE-NOTE", userId: "user_1", model: "openai/gpt-6-luna", chatId } },
        step
      )
      .catch((e) => {
        if (e !== stop) throw e;
      });
    return lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  }

  it("a draft that fails once and then succeeds writes two records with the same instance id", async () => {
    calls.failDraftTimes = 1;
    const records = (await run("chat-3")).filter((r) => r.workflow.step === "draft");
    expect(records).toHaveLength(2);
    expect(records.map((r) => r.workflow.instanceId)).toEqual(["run-7", "run-7"]);
    expect(records.map((r) => r.workflow.attempt)).toEqual([1, 2]);
    expect(records[0]).toMatchObject({ level: "error", error: { message: "model returned off-schema output" }, workflow: { outcome: "failed" } });
    expect(records[1].workflow.outcome).toBe("ok");
    expect(records[1]).toMatchObject({ user: { id: "user_1" }, chat: { id: "chat-3" }, environment: "production" });
    expect(typeof records[1].durationMs).toBe("number");
  });

  it("writes one record per step attempt, and none holds the log, the note or the draft", async () => {
    const records = await run();
    expect(records.map((r) => r.workflow.step)).toEqual(["redact", "draft"]);
    const all = lines.join("\n");
    for (const text of ["SECRET-LOG-TEXT", "hunter2", "PRIVATE-NOTE", "A drafted title", "A drafted summary."]) {
      expect(all).not.toContain(text);
    }
    expect(records[0].chat).toBeUndefined();
  });
});
