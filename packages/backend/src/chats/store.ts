import type { UIMessage } from "ai";

export type ChatSummary = { id: string; title: string; updatedAt: number };

/**
 * Creates the chat for its owner if it doesn't exist yet, then reports whether
 * the caller owns it. The id comes from the client, so this runs before
 * anything is loaded or saved: a taken id is refused, never overwritten.
 */
export async function claimChat(
  db: D1Database,
  id: string,
  owner: string
): Promise<{ owned: false } | { owned: true; titled: boolean }> {
  await db
    .prepare("INSERT OR IGNORE INTO chats (id, user_id, updated_at) VALUES (?, ?, ?)")
    .bind(id, owner, Date.now())
    .run();
  const row = await db
    .prepare("SELECT user_id, title FROM chats WHERE id = ?")
    .bind(id)
    .first<{ user_id: string; title: string | null }>();
  return row?.user_id === owner
    ? { owned: true, titled: row.title !== null }
    : { owned: false };
}

/** The chat and its messages, or null when it doesn't exist or isn't the owner's. */
export async function loadChat(
  db: D1Database,
  id: string,
  owner: string
): Promise<{ id: string; title: string | null; messages: UIMessage[] } | null> {
  const chat = await db
    .prepare("SELECT id, title FROM chats WHERE id = ? AND user_id = ?")
    .bind(id, owner)
    .first<{ id: string; title: string | null }>();
  if (!chat) return null;
  const { results } = await db
    .prepare("SELECT ui_message FROM messages WHERE chat_id = ? ORDER BY seq")
    .bind(id)
    .all<{ ui_message: string }>();
  return { ...chat, messages: results.map((r) => JSON.parse(r.ui_message) as UIMessage) };
}

/**
 * Stores the conversation as it stands after a response, Rewrites every message: a continuation (after a
 * confirmation) changes the last one in place.
 */
export async function saveChat(
  db: D1Database,
  id: string,
  { messages, title }: { messages: UIMessage[]; title?: string }
): Promise<void> {
  await db.batch([
    ...messages.map((message, seq) =>
      db
        .prepare(
          `INSERT INTO messages (chat_id, seq, ui_message) VALUES (?, ?, ?)
           ON CONFLICT (chat_id, seq) DO UPDATE SET ui_message = excluded.ui_message`
        )
        .bind(id, seq, JSON.stringify(message))
    ),
    db.prepare("DELETE FROM messages WHERE chat_id = ? AND seq >= ?").bind(id, messages.length),
    // The first title wins: later answers never rename the chat.
    db
      .prepare(
        "UPDATE chats SET title = COALESCE(title, ?), updated_at = ? WHERE id = ?"
      )
      .bind(title ?? null, Date.now(), id),
  ]);
}

/**
 * A title from the first user message, for when the model's own title is
 * missing (its follow-up call failed). The sidebar lists titled chats only, so
 * without one the saved conversation could never be reopened.
 */
export function fallbackTitle(messages: UIMessage[]): string | undefined {
  const text = messages
    .find((m) => m.role === "user")
    ?.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** The owner's titled chats, most recent first. */
export async function listChats(db: D1Database, owner: string): Promise<ChatSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, title, updated_at FROM chats
       WHERE user_id = ? AND title IS NOT NULL
       ORDER BY updated_at DESC LIMIT 100`
    )
    .bind(owner)
    .all<{ id: string; title: string; updated_at: number }>();
  return results.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
}
