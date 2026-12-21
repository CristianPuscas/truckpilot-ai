import { AlertOctagon, Info, Sparkles, TriangleAlert } from "lucide-react";

import type { HosExplanation } from "@/domain/hos";
import { cn } from "@/lib/utils";

const SEVERITY = {
  critical: { icon: AlertOctagon, className: "text-red-600", label: "Critical" },
  warning: { icon: TriangleAlert, className: "text-amber-600", label: "Warning" },
  info: { icon: Info, className: "text-sky-600", label: "Info" },
} as const;

/**
 * "Explain" panel: renders the engine's own explanation (`result.explain`):
 * a headline and coded reasons with CFR references. Nothing is recomputed here.
 */
export function ExplainPanel({ explain, className }: { explain: HosExplanation; className?: string }) {
  // The disclaimer reason duplicates the always-visible HosDisclaimer.
  const reasons = explain.reasons.filter((r) => r.code !== "DISCLAIMER");
  return (
    <section className={cn("rounded-lg border bg-card shadow-xs", className)} aria-labelledby="hos-explain-title" data-testid="explain-panel">
      <header className="flex items-start gap-2 border-b px-4 py-3">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 id="hos-explain-title" className="text-base font-semibold">
            Explain
          </h2>
          <p className="text-sm text-foreground" data-testid="explain-headline">
            {explain.headline}
          </p>
        </div>
      </header>
      <ul className="divide-y">
        {reasons.map((r, i) => {
          const s = SEVERITY[r.severity];
          const Icon = s.icon;
          return (
            <li key={`${r.code}-${i}`} className="flex items-start gap-2.5 px-4 py-2.5 text-sm" data-code={r.code}>
              <Icon className={cn("mt-0.5 size-4 shrink-0", s.className)} aria-label={s.label} />
              <div className="min-w-0 flex-1">
                <p>{r.text}</p>
                <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <span className="font-mono">{r.code}</span>
                  {r.cfr ? <span>49 CFR {r.cfr.replace(/^49 CFR\s*/i, "")}</span> : null}
                </p>
              </div>
            </li>
          );
        })}
        {reasons.length === 0 ? <li className="px-4 py-3 text-sm text-muted-foreground">No further reasons.</li> : null}
      </ul>
    </section>
  );
}
