import { Check, Loader2, X } from "lucide-react";

import { cn } from "@/lib/utils";

import type { ToolChip } from "./sse";

/** "Checked HOS for DEMO-005" chips: which read-only tools the assistant used. */
export function ToolChips({ tools, className }: { tools: ToolChip[]; className?: string }) {
  if (!tools.length) return null;
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)} aria-label="Data the assistant checked">
      {tools.map((t, i) => (
        <li
          key={`${t.name}-${i}`}
          data-testid="assistant-tool-chip"
          data-status={t.status}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
            t.status === "error" ? "border-destructive/40 text-destructive" : "bg-muted/60 text-muted-foreground",
          )}
        >
          {t.status === "start" ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : t.status === "done" ? (
            <Check className="size-3 text-emerald-600" aria-hidden />
          ) : (
            <X className="size-3" aria-hidden />
          )}
          <span>{t.label || t.name}</span>
          <span className="sr-only">{t.status === "start" ? "(running)" : t.status === "done" ? "(done)" : "(failed)"}</span>
        </li>
      ))}
    </ul>
  );
}
