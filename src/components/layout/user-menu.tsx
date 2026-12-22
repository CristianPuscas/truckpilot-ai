"use client";

import { Check, ChevronsUpDown, Languages, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale, useT } from "@/i18n/client";
import { LOCALE_LABELS, LOCALES } from "@/i18n/config";
import type { StaffSession } from "@/lib/auth/types";
import { setLocale } from "@/server/actions/locale";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function UserMenu({
  staff,
  signOut,
}: {
  staff: StaffSession;
  signOut: () => Promise<void>;
}) {
  const [pending, startTransition] = useTransition();
  const [switching, startSwitch] = useTransition();
  const t = useT("common");
  const locale = useLocale();
  const roleLabel = t.dynamic(`status.role.${staff.role}`, undefined, staff.role);

  function switchLanguage(next: string) {
    if (next === locale) return;
    // The action sets the cookie (+ profile); Next re-renders the route in the new language.
    startSwitch(async () => {
      const result = await setLocale(next);
      if (!result.ok) toast.error(result.error.message);
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg py-1 pr-1.5 pl-1 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 aria-expanded:bg-muted"
          aria-label={t("userMenu.label", { name: staff.fullName })}
        >
          <Avatar className="size-8 rounded-lg">
            <AvatarFallback className="rounded-lg bg-[#0B1B33] text-xs font-semibold text-white">
              {initials(staff.fullName)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden min-w-0 flex-col leading-tight lg:flex">
            <span className="max-w-40 truncate text-[13px] font-medium">{staff.fullName}</span>
            <span className="text-[11px] text-muted-foreground">{roleLabel}</span>
          </span>
          <ChevronsUpDown className="hidden size-3.5 text-muted-foreground lg:block" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-1.5 py-2 font-normal">
          <span className="truncate text-sm font-medium text-foreground">{staff.fullName}</span>
          <span className="truncate text-xs text-muted-foreground">{staff.email}</span>
          <StatusBadge domain="role" value={staff.role} className="mt-0.5 w-fit" />
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link href="/settings/profile">
              <UserRound />
              {t("userMenu.profile")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={switching} data-testid="language-menu">
              <Languages />
              <span className="flex-1">{t("userMenu.language")}</span>
              <span className="text-xs text-muted-foreground">{LOCALE_LABELS[locale]}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-40">
              {LOCALES.map((l) => (
                <DropdownMenuItem
                  key={l}
                  lang={l}
                  data-locale={l}
                  disabled={switching}
                  onSelect={() => switchLanguage(l)}
                >
                  <Check className={l === locale ? "opacity-100" : "opacity-0"} aria-hidden />
                  {LOCALE_LABELS[l]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={pending}
          onSelect={(e) => {
            e.preventDefault();
            startTransition(async () => {
              await signOut();
            });
          }}
        >
          <LogOut />
          {pending ? t("userMenu.signingOut") : t("userMenu.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UserMenuSkeleton() {
  return (
    <div className="flex items-center gap-2 px-1" aria-hidden>
      <Skeleton className="size-8 rounded-lg" />
      <div className="hidden flex-col gap-1 lg:flex">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-2.5 w-14" />
      </div>
    </div>
  );
}
