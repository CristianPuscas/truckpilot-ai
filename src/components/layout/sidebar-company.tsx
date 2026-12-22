import { Building2 } from "lucide-react";

import { DemoDataPill } from "@/components/shared/demo-data-banner";
import { getT } from "@/i18n/server";

/** Sidebar footer: company name, plus a "Demo data" pill on seeded databases (§6.5). */
export async function SidebarCompany({
  companyName,
  isDemo,
}: {
  companyName: string | null;
  isDemo: boolean;
}) {
  const t = await getT("common");
  return (
    <div className="flex items-center gap-2.5 rounded-md px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-sidebar-foreground ring-1 ring-sidebar-border ring-inset"
        title={companyName ?? undefined}
      >
        <Building2 className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-1 group-data-[collapsible=icon]:hidden">
        <span className="truncate text-xs font-medium text-sidebar-foreground">
          {companyName ?? t("shell.company")}
        </span>
        {isDemo ? (
          <DemoDataPill className="w-fit" label={t("demo.pill")} />
        ) : (
          <span className="text-[10px] text-sidebar-muted">{t("shell.internalSystem")}</span>
        )}
      </div>
    </div>
  );
}

export function SidebarCompanySkeleton() {
  return (
    <div className="flex items-center gap-2.5 px-1" aria-hidden>
      <span className="size-8 shrink-0 rounded-md bg-sidebar-accent" />
      <span className="h-3 w-28 rounded bg-sidebar-accent group-data-[collapsible=icon]:hidden" />
    </div>
  );
}
