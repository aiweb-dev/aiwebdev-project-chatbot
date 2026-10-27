import { createFileRoute } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/")({
  component: ChatPage,
});

// The AI SDK's message format: a role and a list of parts. The route converts it for the model.
function textMessage(role: "user" | "assistant", text: string): UIMessage {
  return { id: crypto.randomUUID(), role, parts: [{ type: "text", text }] };
}

function ChatPage() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    // Send the whole conversation: the model remembers nothing between requests.
    const conversation = [...messages, textMessage("user", text)];
    setMessages(conversation);
    setInput("");
    setError(null);
    setBusy(true);
    try {
      // Same origin: Vite proxies /api to the backend in dev.
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: conversation }),
      });
      if (!res.ok) throw new Error(`The chat route answered ${res.status}`);
      const { text: reply } = (await res.json()) as { text: string };
      setMessages([...conversation, textMessage("assistant", reply)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((message) => (
          <div key={message.id}>
            <div className="text-xs font-medium text-muted-foreground">
              {message.role === "user" ? "You" : "Assistant"}
            </div>
            {/* Only text for now: the reply arrives as one text part. */}
            <div className="whitespace-pre-wrap">
              {message.parts.map((part, i) => (part.type === "text" ? <span key={i}>{part.text}</span> : null))}
            </div>
          </div>
        ))}
        {busy && <div className="text-sm text-muted-foreground">Waiting for the whole reply…</div>}
        {error && <div className="text-sm text-destructive">{error}</div>}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 border-t p-4">
        <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a message..." />
        <Button type="submit" disabled={busy || !input.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}
