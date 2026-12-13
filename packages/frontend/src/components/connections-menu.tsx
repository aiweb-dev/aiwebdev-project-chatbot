import { useState } from "react";
import { PlugIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { connectionsStore, personaLabel, trackerEntry, useConnections, type ConnectionEntry } from "@/lib/connections";

const STATUS_TEXT: Record<ConnectionEntry["status"], string> = {
  connected: "Connected",
  not_connected: "Not connected",
  unavailable: "Unavailable right now",
  public: "Public · no sign-in needed",
};

const DOT: Record<ConnectionEntry["status"], string> = {
  connected: "bg-emerald-500",
  not_connected: "bg-muted-foreground/40",
  unavailable: "bg-amber-500",
  public: "bg-sky-500",
};

function statusLine(entry: ConnectionEntry): string {
  if (entry.status !== "connected") return STATUS_TEXT[entry.status];
  const who = personaLabel(entry);
  // Dev tokens: the persona comes from ISSUE_TRACKER_PERSONA, not a login.
  const prefix = entry.canManage ? "Connected" : "Development persona";
  return who ? `${prefix} as ${who}` : prefix;
}

/**
 * What the chatbot is connected to, and as whom (design D4). Connect, switch
 * user and disconnect act on the issue tracker; each must start the popup
 * inside the menu item's click, so they call the store directly.
 */
export function ConnectionsMenu() {
  const snapshot = useConnections();
  const tracker = trackerEntry(snapshot);
  const [busy, setBusy] = useState(false);

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };

  return (
    <DropdownMenu onOpenChange={(open) => open && void connectionsStore().refresh()}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Connections">
          {busy ? <Spinner /> : <PlugIcon />}
          <span className="hidden sm:inline">
            {tracker?.status === "connected" && personaLabel(tracker) ? personaLabel(tracker) : "Connections"}
          </span>
          {tracker && <span className={cn("size-2 rounded-full", DOT[tracker.status])} aria-hidden />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Connections</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {snapshot.status === "loading" && <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading…</p>}
        {snapshot.status === "error" && (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">Couldn't load your connections.</p>
        )}
        {snapshot.status === "ready" &&
          snapshot.servers.map((entry) => (
            <div key={entry.name} className="px-2 py-1.5">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className={cn("size-2 rounded-full", DOT[entry.status])} aria-hidden />
                {entry.title}
              </div>
              <div className="pl-4 text-xs text-muted-foreground">{statusLine(entry)}</div>
              {entry.name === "issue-tracker" && entry.canManage && (
                <div className="mt-1 pl-2">
                  {entry.status === "connected" ? (
                    <>
                      <DropdownMenuItem disabled={busy} onSelect={() => run(() => connectionsStore().switchUser())}>
                        Switch user
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={busy}
                        className="text-destructive focus:text-destructive"
                        onSelect={() => run(() => connectionsStore().disconnect())}
                      >
                        Disconnect
                      </DropdownMenuItem>
                    </>
                  ) : entry.status === "not_connected" ? (
                    <DropdownMenuItem disabled={busy} onSelect={() => run(() => connectionsStore().connect())}>
                      Connect
                    </DropdownMenuItem>
                  ) : null}
                </div>
              )}
            </div>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
