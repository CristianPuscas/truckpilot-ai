import Link from "next/link";
import type { ReactNode } from "react";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

import { LogoMark, Wordmark } from "./logo";
import { LocalizedSidebarRail } from "./sidebar-toggle";

/**
 * Navy app sidebar frame. The role-filtered nav and the company footer are
 * request-time (session) content, so the layout passes them in as slots
 * wrapped in <Suspense>.
 */
export function AppSidebar({ nav, footer }: { nav: ReactNode; footer: ReactNode }) {
  return (
    <Sidebar collapsible="icon" className="border-r-0">
      <SidebarHeader className="h-14 justify-center border-b border-sidebar-border/70 px-3 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              size="lg"
              tooltip="TruckPilot AI"
              className="h-10 gap-2.5 px-1 hover:bg-transparent active:bg-transparent group-data-[collapsible=icon]:p-0!"
            >
              <Link href="/dashboard" aria-label="TruckPilot AI">
                <LogoMark className="size-8!" />
                <Wordmark />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-0 px-1 py-2 scrollbar-thin">{nav}</SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border/70 p-3 group-data-[collapsible=icon]:p-2">
        {footer}
      </SidebarFooter>
      <LocalizedSidebarRail />
    </Sidebar>
  );
}

export function SidebarNavSkeleton() {
  return (
    <div className="flex flex-col gap-4 px-2 py-2" aria-hidden>
      {[4, 4, 2, 1].map((count, g) => (
        <div key={g} className="flex flex-col gap-1">
          <div className="mb-1 h-3 w-20 rounded bg-sidebar-accent/60 group-data-[collapsible=icon]:hidden" />
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="flex h-9 items-center gap-2 rounded-md px-2">
              <span className="size-4 shrink-0 rounded bg-sidebar-accent/80" />
              <span
                className="h-3 rounded bg-sidebar-accent/70 group-data-[collapsible=icon]:hidden"
                style={{ width: `${55 + ((g * 3 + i * 7) % 35)}%` }}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
