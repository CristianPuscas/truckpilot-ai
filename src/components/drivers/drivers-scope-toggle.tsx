"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { cn } from "@/lib/utils";

/**
 * Dispatcher-only "My drivers / All drivers" switch for the Drivers list.
 * "My drivers" is the default for dispatchers, so "All" is written as `scope=all`.
 */
export function DriversScopeToggle({ scope }: { scope: "mine" | "all" }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function set(next: "all" | "mine") {
    if (next === scope) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("scope", next);
    params.delete("page");
    startTransition(() => router.replace(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  return (
    <div
      role="radiogroup"
      aria-label="Driver scope"
      className={cn(
        "inline-flex h-8 items-center rounded-lg border bg-card p-0.5 text-[13px] shadow-xs",
        pending && "opacity-70",
      )}
    >
      {(
        [
          ["mine", "My drivers"],
          ["all", "All drivers"],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={scope === value}
          onClick={() => set(value)}
          className={cn(
            "h-full rounded-md px-3 font-medium transition-colors",
            scope === value
              ? "bg-primary text-primary-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
