import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { claimChat, fallbackTitle, loadChat, saveChat } from "./store";
import { sqliteD1 } from "./sqlite-d1.test-helper";

const user = (text: string): UIMessage => ({ id: "u", role: "user", parts: [{ type: "text", text }] });
const msg = (id: string, role: "user" | "assistant", text: string): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
});
const texts = (messages: UIMessage[]) => messages.map((m) => (m.parts[0] as { text: string }).text);

async function claim(db: D1Database, id = "c1", owner = "alice") {
  const result = await claimChat(db, id, owner);
  if (!result.owned) throw new Error("expected to own the chat");
  return result.seq;
}

describe("claimChat", () => {
  it("gives each request of a chat the next number", async () => {
    const { d1 } = sqliteD1();
    expect(await claim(d1)).toBe(1);
    expect(await claim(d1)).toBe(2);
  });

  it("refuses someone else's chat without touching it", async () => {
    const { d1, raw } = sqliteD1();
    await claim(d1, "c1", "alice");
    expect(await claimChat(d1, "c1", "mallory")).toEqual({ owned: false });
    expect(raw.prepare("SELECT request_seq FROM chats WHERE id = 'c1'").get()).toEqual({ request_seq: 1 });
  });
});

describe("saveChat: the newest request wins", () => {
  it("saves a fresh chat", async () => {
    const { d1 } = sqliteD1();
    const seq = await claim(d1);
    expect(await saveChat(d1, "c1", { messages: [msg("u1", "user", "hi"), msg("a1", "assistant", "hello")], title: "Hi", seq })).toBe(true);
    const chat = await loadChat(d1, "c1", "alice");
    expect(chat?.title).toBe("Hi");
    expect(texts(chat!.messages)).toEqual(["hi", "hello"]);
  });

  it("drops an older request's save that lands after a newer one (stop, then send at once)", async () => {
    const { d1 } = sqliteD1();
    const stopped = await claim(d1); // request A: its reply is stopped mid-way
    const next = await claim(d1); // request B: the user's next message, sent right away
    const partial = msg("a1", "assistant", "Partial ans");
    await saveChat(d1, "c1", {
      messages: [msg("u1", "user", "q1"), partial, msg("u2", "user", "q2"), msg("a2", "assistant", "answer 2")],
      seq: next,
    });
    // A's save arrives late, holding only its own two messages.
    expect(await saveChat(d1, "c1", { messages: [msg("u1", "user", "q1"), partial], seq: stopped })).toBe(false);
    const chat = await loadChat(d1, "c1", "alice");
    expect(texts(chat!.messages)).toEqual(["q1", "Partial ans", "q2", "answer 2"]);
  });

  it("keeps the newer of two equal-length saves (a confirmation's paused half arriving late)", async () => {
    const { d1 } = sqliteD1();
    const paused = await claim(d1);
    const continued = await claim(d1);
    await saveChat(d1, "c1", { messages: [msg("u1", "user", "q"), msg("a1", "assistant", "done after approval")], seq: continued });
    await saveChat(d1, "c1", { messages: [msg("u1", "user", "q"), msg("a1", "assistant", "waiting for approval")], seq: paused });
    const chat = await loadChat(d1, "c1", "alice");
    expect(texts(chat!.messages)).toEqual(["q", "done after approval"]);
  });

  it("applies saves that arrive in order, shortening the chat when a save has fewer messages", async () => {
    const { d1 } = sqliteD1();
    const first = await claim(d1);
    await saveChat(d1, "c1", { messages: [msg("u1", "user", "a"), msg("a1", "assistant", "b"), msg("u2", "user", "c")], seq: first });
    const second = await claim(d1);
    expect(await saveChat(d1, "c1", { messages: [msg("u1", "user", "a")], title: "A", seq: second })).toBe(true);
    const chat = await loadChat(d1, "c1", "alice");
    expect(texts(chat!.messages)).toEqual(["a"]);
  });

  it("keeps the first title", async () => {
    const { d1 } = sqliteD1();
    await saveChat(d1, "c1", { messages: [msg("u1", "user", "a")], title: "First", seq: await claim(d1) });
    await saveChat(d1, "c1", { messages: [msg("u1", "user", "a")], title: "Second", seq: await claim(d1) });
    expect((await loadChat(d1, "c1", "alice"))?.title).toBe("First");
  });
});

describe("fallbackTitle", () => {
  it("uses the first user message", () => {
    expect(fallbackTitle([user("  Say hi\n in 5 words ")])).toBe("Say hi in 5 words");
  });

  it("shortens long messages to 60 characters", () => {
    const title = fallbackTitle([user("x".repeat(200))]);
    expect(title).toHaveLength(60);
    expect(title?.endsWith("...")).toBe(true);
  });

  it("has nothing to offer without user text", () => {
    expect(fallbackTitle([])).toBeUndefined();
  });
});
