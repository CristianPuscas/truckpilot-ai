import { Msg } from "@/i18n/client";
import { cn } from "@/lib/utils";

/** TruckPilot AI logo mark: a highway vanishing into a heading chevron. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden
      className={cn("size-8 shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" fill="#2563EB" />
      <path d="M16 6.5 24 14h-4.6L16 10.9 12.6 14H8z" fill="#fff" />
      <path d="M13.2 16.5h5.6L22 26h-3.2l-.9-3h-3.8l-.9 3H10z" fill="#fff" fillOpacity=".92" />
      <path d="M15.3 21h1.4l-.2-2.6h-1z" fill="#1D4ED8" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-col leading-none", className)}>
      <span className="truncate text-[15px] font-semibold tracking-tight text-white">
        TruckPilot <span className="text-blue-400">AI</span>
      </span>
      <span className="mt-1 truncate text-[10px] font-medium tracking-[0.14em] text-sidebar-muted uppercase">
        <Msg ns="common" k="shell.tagline" />
      </span>
    </span>
  );
}
