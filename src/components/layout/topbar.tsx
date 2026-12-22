import { Suspense, type ReactNode } from "react";

import { Separator } from "@/components/ui/separator";
import { Breadcrumbs } from "./breadcrumbs";
import { LocalizedSidebarTrigger } from "./sidebar-toggle";

/**
 * 56 px white topbar (§6.2): sidebar toggle, breadcrumbs, then the
 * session-dependent slots (notifications bell, user menu) streamed in by the layout.
 */
export function Topbar({ children }: { children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 md:px-4">
      <LocalizedSidebarTrigger className="-ml-1 text-muted-foreground hover:text-foreground" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-5" />
      <Suspense fallback={<div className="h-4 w-40 animate-pulse rounded bg-muted" />}>
        <Breadcrumbs />
      </Suspense>
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </header>
  );
}
