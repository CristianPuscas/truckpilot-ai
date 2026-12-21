import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Two-column settings section: title/description on the left, content card on the right. */
export function SettingsSection({
  title,
  description,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("grid gap-4 xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] xl:gap-8", className)}>
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="rounded-lg border bg-card p-5 shadow-sm sm:p-6">{children}</div>
    </section>
  );
}
