"use client";

import { Suspense, type ComponentProps } from "react";

import { SidebarRail, SidebarTrigger } from "@/components/ui/sidebar";
import { useT } from "@/i18n/client";

/*
 * The sidebar toggle and rail live in the static shell; their accessible names are
 * translated, so the localized variant streams in while an unlabeled one holds the slot.
 */

function TriggerInner(props: ComponentProps<typeof SidebarTrigger>) {
  const t = useT("common");
  return <SidebarTrigger {...props} label={t("a11y.toggleSidebar")} />;
}

export function LocalizedSidebarTrigger(props: ComponentProps<typeof SidebarTrigger>) {
  return (
    <Suspense fallback={<SidebarTrigger {...props} label="" />}>
      <TriggerInner {...props} />
    </Suspense>
  );
}

function RailInner() {
  const t = useT("common");
  return <SidebarRail label={t("a11y.toggleSidebar")} />;
}

export function LocalizedSidebarRail() {
  return (
    <Suspense fallback={<SidebarRail label="" />}>
      <RailInner />
    </Suspense>
  );
}
