import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { progressLabel, type Progress } from "@/lib/progress";
import { BrainIcon, LoaderCircleIcon, WrenchIcon } from "lucide-react";

/**
 * The live row under the conversation while a reply is in flight and nothing
 * else is moving (design D1). The live region stays mounted, so screen readers
 * announce each change; the shimmer turns off under reduced motion.
 */
export function ProgressRow({ progress }: { progress: Progress | null }) {
  return (
    <div role="status" aria-live="polite">
      {progress && (
        <Trace className="not-prose">
          <TraceLine status="running">
            <TraceIcon>
              {progress.kind === "thinking" ? (
                <BrainIcon />
              ) : progress.kind === "tool" ? (
                <WrenchIcon />
              ) : (
                <LoaderCircleIcon className="motion-safe:animate-spin" />
              )}
            </TraceIcon>
            <TraceTitle>{progressLabel(progress)}</TraceTitle>
          </TraceLine>
        </Trace>
      )}
    </div>
  );
}
