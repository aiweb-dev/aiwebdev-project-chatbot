import { Hono } from "hono";
import type { AppEnv } from "../types";
import { listChats, loadChat } from "../chats/store";

const chats = new Hono<AppEnv>();

/** The caller's titled conversations, most recent first, for the history sidebar. */
chats.get("/chats", async (c) => {
  return c.json(await listChats(c.env.DB, c.get("userId")));
});

/** One conversation with its messages. Someone else's reads as not found. */
chats.get("/chats/:id", async (c) => {
  const chat = await loadChat(c.env.DB, c.req.param("id"), c.get("userId"));
  if (!chat) return c.json({ error: "Not found" }, 404);
  return c.json(chat);
});

export default chats;
