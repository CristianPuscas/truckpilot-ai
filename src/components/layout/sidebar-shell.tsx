"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";

import { SidebarProvider } from "@/components/ui/sidebar";

/** Expanded sidebar from 1280 px; icon rail below; sheet under 768 px (ui/sidebar). */
const WIDE_QUERY = "(min-width: 1280px)";

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(WIDE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

/**
 * Controls the shadcn SidebarProvider so the sidebar follows the viewport
 * (expanded ≥1280, collapsed icon rail at 768–1279) while still honouring the
 * user's manual toggle until the next breakpoint change.
 */
export function SidebarShell({ children }: { children: ReactNode }) {
  const isWide = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => true,
  );
  const [override, setOverride] = useState<{ open: boolean; wide: boolean } | null>(null);
  const open = override && override.wide === isWide ? override.open : isWide;

  return (
    <SidebarProvider
      open={open}
      onOpenChange={(next) => setOverride({ open: next, wide: isWide })}
      className="bg-background"
    >
      {children}
    </SidebarProvider>
  );
}
