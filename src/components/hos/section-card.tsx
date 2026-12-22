import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Card with a header row (title, optional description and actions) used across HOS pages. */
export function HosSection({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  testId,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  testId?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border bg-card shadow-xs", className)} data-testid={testId}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={cn(bodyClassName)}>{children}</div>
    </section>
  );
}
