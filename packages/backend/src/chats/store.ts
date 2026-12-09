import type { UIMessage } from "ai";

export type ChatSummary = { id: string; title: string; updatedAt: number };

/**
 * Creates the chat for its owner if it doesn't exist yet, then reports whether
 * the caller owns it. The id comes from the client, so this runs before
 * anything is loaded or saved: a taken id is refused, never overwritten.
 *
 * An owned claim also takes the chat's next request number (`seq`), which the
 * request's save passes to `saveChat`: the newest request wins (design D5).
 */
export async function claimChat(
  db: D1Database,
  id: string,
  owner: string
): Promise<{ owned: false } | { owned: true; titled: boolean; seq: number }> {
  await db
    .prepare("INSERT OR IGNORE INTO chats (id, user_id, updated_at) VALUES (?, ?, ?)")
    .bind(id, owner, Date.now())
    .run();
  // The owner check and the bump are one statement: someone else's chat is
  // never touched.
  const row = await db
    .prepare("UPDATE chats SET request_seq = request_seq + 1 WHERE id = ? AND user_id = ? RETURNING request_seq, title")
    .bind(id, owner)
    .first<{ request_seq: number; title: string | null }>();
  return row ? { owned: true, titled: row.title !== null, seq: row.request_seq } : { owned: false };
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
 * Stores the conversation as it stands after a response. Rewrites every
 * message: a continuation (after a confirmation) changes the last one in place.
 *
 * Only the newest request's save counts: every statement runs only while the
 * chat's `saved_seq` is below this request's `seq`, and the batch is one
 * transaction, so a late save from an older request (a stopped reply, or the
 * paused half of a confirmation) writes nothing. The newer request was built
 * from what the client saw, so nothing it showed is lost. Returns whether the
 * save was applied.
 */
export async function saveChat(
  db: D1Database,
  id: string,
  { messages, title, seq }: { messages: UIMessage[]; title?: string; seq: number }
): Promise<boolean> {
  const newest = "(SELECT saved_seq FROM chats WHERE id = ?) < ?";
  const results = await db.batch([
    ...messages.map((message, index) =>
      db
        .prepare(
          `INSERT INTO messages (chat_id, seq, ui_message) SELECT ?, ?, ? WHERE ${newest}
           ON CONFLICT (chat_id, seq) DO UPDATE SET ui_message = excluded.ui_message`
        )
        .bind(id, index, JSON.stringify(message), id, seq)
    ),
    db.prepare(`DELETE FROM messages WHERE chat_id = ? AND seq >= ? AND ${newest}`).bind(id, messages.length, id, seq),
    // Last, so the checks above still see the previous saved_seq. The first
    // title wins: later answers never rename the chat.
    db
      .prepare("UPDATE chats SET saved_seq = ?, title = COALESCE(title, ?), updated_at = ? WHERE id = ? AND saved_seq < ?")
      .bind(seq, title ?? null, Date.now(), id, seq),
  ]);
  return (results.at(-1)?.meta.changes ?? 0) > 0;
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
