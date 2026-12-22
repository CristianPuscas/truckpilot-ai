"use client";

import { Building2, UserCircle2, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

const ICONS = { profile: UserCircle2, users: Users, company: Building2 } as const;

export type SettingsNavItem = {
  key: keyof typeof ICONS;
  href: string;
  label: string;
  description: string;
};

/** Settings section navigation. Items are pre-filtered by role on the server. */
export function SettingsNav({ items, label }: { items: SettingsNavItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto lg:flex-col">
      {items.map((item) => {
        const Icon = ICONS[item.key];
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex shrink-0 items-start gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
              active
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon
              className={cn("mt-0.5 size-4 shrink-0", active ? "text-primary" : "text-muted-foreground")}
              aria-hidden
            />
            <span className="min-w-0">
              <span className="block font-medium">{item.label}</span>
              <span className="hidden text-xs text-muted-foreground lg:block">{item.description}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
