import { Hono } from "hono";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import type { AppEnv } from "../types";

const chat = new Hono<AppEnv>();

chat.post("/chat", async (c) => {
  const { messages } = await c.req.json();
  const openai = createOpenAI({ apiKey: c.env.OPENAI_API_KEY });

  const result = streamText({
    model: openai("gpt-6-luna"),
    system: "You are a helpful assistant.",
    messages: await convertToModelMessages(messages),
    // Fires when the client stops the reply or goes away
    // (`enable_request_signal`), so generation stops with it.
    abortSignal: c.req.raw.signal,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
});

export default chat;
