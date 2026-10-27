import { Spinner } from "@/components/ui/spinner";
import { progressLabel, type Progress } from "@/lib/progress";

/**
 * The live row under the conversation while a reply is in flight and nothing
 * else is moving (design D1). The live region stays mounted, so screen readers
 * announce each change; the spinner stops under reduced motion.
 */
export function ProgressRow({ progress }: { progress: Progress | null }) {
  return (
    <div role="status" aria-live="polite">
      {progress && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-hidden className="motion-reduce:animate-none" />
          {progressLabel(progress)}
        </p>
      )}
    </div>
  );
}
