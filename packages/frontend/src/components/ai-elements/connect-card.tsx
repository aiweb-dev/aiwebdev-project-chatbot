import { useEffect, useRef, useState } from "react";
import { PlugIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import type { ToolPart } from "@/components/ai-elements/tool";
import { connectionsStore, personaLabel, trackerEntry, useConnections, type ConnectOutcome } from "@/lib/connections";

/** The assistant's `connectIssueTracker` call's output (backend tools/connect-issue-tracker.ts). */
type ConnectOutput = { connected: boolean; persona?: { name: string; role: string | null } };

type Answer = (response: { id: string; approved: boolean; reason?: string }) => void;

/** Set before a same-tab login (popup blocked), so the card continues once the user is back. */
const resumeKey = (approvalId: string) => `connect-resume:${approvalId}`;

const OUTCOME_NOTE: Partial<Record<ConnectOutcome, string>> = {
  denied: "Access wasn't allowed. You can try again.",
  error: "The sign-in didn't finish. You can try again.",
  closed: "The sign-in window was closed. You can try again.",
};

/**
 * The assistant asked to connect the issue tracker (design D1, D2, D4).
 * Connect opens the tracker login in a popup. Once the tracker is connected,
 * from this card, the Connections menu or another tab, a pending card
 * approves its call and the chat continues. A card that finds the tracker
 * already connected when it first renders (e.g. a reopened chat) asks before
 * continuing instead.
 */
export function ConnectCard({ part, onAnswer }: { part: ToolPart; onAnswer: Answer }) {
  const snapshot = useConnections();
  const entry = trackerEntry(snapshot);
  const approval = "approval" in part ? part.approval : undefined;
  const pending = part.state === "approval-requested" && approval?.approved === undefined;

  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const answered = useRef(false);
  // The tracker's status when this card first saw it: continue on our own
  // only when it becomes connected while the card is on screen.
  const initial = useRef<string | undefined>(undefined);
  if (initial.current === undefined && entry) initial.current = entry.status;

  const approve = () => {
    if (!approval || answered.current) return;
    answered.current = true;
    sessionStorage.removeItem(resumeKey(approval.id));
    onAnswer({ id: approval.id, approved: true });
  };

  useEffect(() => {
    if (!pending || !approval || entry?.status !== "connected") return;
    const resumed = sessionStorage.getItem(resumeKey(approval.id)) !== null;
    if (initial.current !== "connected" || resumed) approve();
    // approve is stable enough: it reads refs and props of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, approval?.id, entry?.status]);

  const connect = async () => {
    if (!approval) return;
    setBusy(true);
    setNote(undefined);
    sessionStorage.setItem(resumeKey(approval.id), "1");
    const outcome = await connectionsStore().connect();
    if (outcome === "redirected") return; // the page is navigating to the login
    sessionStorage.removeItem(resumeKey(approval.id));
    setBusy(false);
    if (outcome === "connected") approve();
    else setNote(OUTCOME_NOTE[outcome]);
  };

  const decline = () => {
    if (!approval || answered.current) return;
    answered.current = true;
    onAnswer({ id: approval.id, approved: false, reason: "The user chose not to connect the issue tracker (Not now). The Connect button is gone." });
  };

  const output = part.state === "output-available" ? (part.output as ConnectOutput | undefined) : undefined;
  const declined = approval?.approved === false || part.state === "output-denied";
  const connectedAs =
    (output?.persona && (output.persona.role ? `${output.persona.name} (${output.persona.role})` : output.persona.name)) ||
    personaLabel(entry);
  const connectedNow = pending ? entry?.status === "connected" : !declined;
  const message = connectedNow ? `Connected${connectedAs ? ` as ${connectedAs}` : ""}.` : pending ? note : undefined;

  return (
    <Card className="my-2 max-w-md shrink-0 gap-3 py-4" role="group" aria-label="Connect the issue tracker">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <PlugIcon className="size-4 text-muted-foreground" />
          Issue tracker
        </CardTitle>
        <CardDescription className="text-xs">
          {pending ? "Connect it so the assistant can work with your issues." : "Connection request"}
        </CardDescription>
      </CardHeader>
      {message && <CardContent className="px-4 text-sm">{message}</CardContent>}
      <CardFooter className="gap-2 px-4">
        {pending ? (
          entry?.status === "connected" ? (
            <Button size="sm" onClick={approve}>
              Continue
            </Button>
          ) : (
            <>
              <Button size="sm" onClick={connect} disabled={busy}>
                {busy && <Spinner />}
                {busy ? "Waiting for sign-in…" : "Connect"}
              </Button>
              <Button size="sm" variant="outline" onClick={decline} disabled={busy}>
                Not now
              </Button>
            </>
          )
        ) : (
          <span className="text-xs text-muted-foreground">{declined ? "Not connected" : "Connected"}</span>
        )}
      </CardFooter>
    </Card>
  );
}
