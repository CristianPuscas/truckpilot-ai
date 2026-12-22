import { AlertTriangle, Ban, Info, KeyRound, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { describeAiState } from "./ai-status";

const TONE_CLASS = {
  info: "border-sky-200 bg-sky-50/70 text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100",
  warning: "border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100",
  error: "border-destructive/30 bg-destructive/5 text-destructive",
} as const;

/**
 * One AI state (not configured, disabled, rate limited, refusal, …) as an
 * accessible notice. `detail` is an optional server message shown under the copy.
 */
export function AiStatusNotice({
  code,
  detail,
  onRetry,
  className,
  compact = false,
}: {
  code: string;
  detail?: string | null;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
}) {
  const state = describeAiState(code);
  const Icon =
    state.code === "NOT_CONFIGURED" ? KeyRound : state.code === "DISABLED" || state.code === "FORBIDDEN" ? Ban : state.tone === "info" ? Info : AlertTriangle;
  const showDetail = detail && detail !== state.title && detail !== state.description;
  return (
    <div
      role={state.tone === "error" ? "alert" : "status"}
      data-testid={`ai-state-${state.code}`}
      className={cn("flex items-start gap-3 rounded-lg border", compact ? "p-2.5 text-xs" : "p-3 text-sm", TONE_CLASS[state.tone], className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{state.title}</p>
        <p className="opacity-90">{state.description}</p>
        {showDetail ? <p className="text-xs opacity-75">{detail}</p> : null}
      </div>
      {onRetry && state.retryable ? (
        <Button type="button" size="sm" variant="outline" onClick={onRetry} className="shrink-0">
          <RotateCcw aria-hidden />
          Try again
        </Button>
      ) : null}
    </div>
  );
}
