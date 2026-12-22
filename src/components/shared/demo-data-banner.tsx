import { FlaskConical } from "lucide-react";

import { getT } from "@/i18n/server";
import { cn } from "@/lib/utils";

/** True when the company name marks the database as demo data (§8: starts with "DEMO"). */
export function isDemoCompanyName(companyName: string | null | undefined): boolean {
  return typeof companyName === "string" && /^DEMO\b/i.test(companyName.trim());
}

/**
 * Persistent banner shown while the database holds seeded demo data (§8).
 * The app shell decides whether to render it from `company_settings.company_name`.
 */
export async function DemoDataBanner({
  companyName,
  className,
}: {
  companyName: string;
  className?: string;
}) {
  const t = await getT("common");
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-900 md:px-6",
        className,
      )}
    >
      <FlaskConical className="size-3.5 shrink-0 text-amber-600" aria-hidden />
      <span className="font-semibold whitespace-nowrap">{t("demo.title")}</span>
      <span className="truncate text-amber-800" title={t("demo.banner", { company: companyName })}>
        {t("demo.banner", { company: companyName })}
      </span>
    </div>
  );
}

/** Small pill for the sidebar footer (`label`: translated "Demo data"). */
export function DemoDataPill({ className, label }: { className?: string; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300 uppercase ring-1 ring-amber-400/30 ring-inset",
        className,
      )}
    >
      {label}
    </span>
  );
}
