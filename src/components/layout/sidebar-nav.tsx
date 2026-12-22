"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useT } from "@/i18n/client";
import type { AppRole } from "@/lib/auth/roles";

import { isNavItemActive, navForRole } from "./nav-config";

/** Grouped, role-filtered navigation (§6.5). Role only hides UI; pages re-check. */
export function SidebarNav({ role }: { role: AppRole }) {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const t = useT("nav");

  return (
    <>
      {navForRole(role).map((group) => (
        <SidebarGroup key={group.key} className="py-1.5">
          <SidebarGroupLabel className="h-7 text-[10.5px] font-semibold tracking-[0.12em] text-sidebar-muted uppercase">
            <span className="truncate">{t.dynamic(`groups.${group.key}`, undefined, group.label)}</span>
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {group.items.map((item) => {
                const active = isNavItemActive(pathname, item);
                const title = t.dynamic(`items.${item.key}.title`, undefined, item.title);
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      tooltip={title}
                      className="relative h-9 font-medium text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 data-active:bg-sidebar-accent data-active:text-white data-active:[&>svg]:text-blue-400"
                    >
                      <Link
                        href={item.href}
                        onClick={() => {
                          if (isMobile) setOpenMobile(false);
                        }}
                      >
                        {active ? (
                          <span
                            aria-hidden
                            className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-sidebar-primary group-data-[collapsible=icon]:hidden"
                          />
                        ) : null}
                        <item.icon aria-hidden />
                        <span className="truncate" title={title}>
                          {title}
                        </span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  );
}
