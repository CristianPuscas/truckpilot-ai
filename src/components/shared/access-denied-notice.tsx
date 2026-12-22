"use client";

import { ShieldX, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";

/**
 * Shown on the dashboard after `requireRole` redirected with `?error=forbidden`
 * (fallback when `authInterrupts`/forbidden() is not enabled).
 */
export function AccessDeniedNotice() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const t = useT("errors");
  if (searchParams.get("error") !== "forbidden") return null;

  function dismiss() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("error");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <div
      role="alert"
      className="mb-4 flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800"
    >
      <ShieldX className="size-4 shrink-0 text-red-600" aria-hidden />
      <span className="flex-1">{t("forbidden.notice")}</span>
      <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label={t("forbidden.dismiss")} className="text-red-700 hover:bg-red-100">
        <X />
      </Button>
    </div>
  );
}
