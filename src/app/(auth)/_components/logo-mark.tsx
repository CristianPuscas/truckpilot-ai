import { cn } from "@/lib/utils";

/** TruckPilot AI mark: a road in perspective under a pilot chevron. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" role="img" aria-label="TruckPilot AI" className={cn("size-10", className)}>
      <defs>
        <linearGradient id="tp-mark-bg" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3B82F6" />
          <stop offset="1" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id="tp-mark-road" x1="20" y1="14" x2="20" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="10" fill="url(#tp-mark-bg)" />
      <path d="M20 6.5 27 12.5 20 10.4 13 12.5Z" fill="#FFFFFF" />
      <path d="M17.2 15.5 10 33.5M22.8 15.5 30 33.5" stroke="url(#tp-mark-road)" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      <path d="M20 19v3.2M20 26.2v4.3" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({
  className,
  tone = "dark",
  tagline = "Fleet operations & compliance",
}: {
  className?: string;
  tone?: "dark" | "light";
  tagline?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <LogoMark className="size-9" />
      <div className="leading-tight">
        <div
          className={cn(
            "text-[15px] font-semibold tracking-tight",
            tone === "light" ? "text-white" : "text-foreground",
          )}
        >
          TruckPilot <span className={tone === "light" ? "text-blue-300" : "text-primary"}>AI</span>
        </div>
        <div className={cn("text-[11px]", tone === "light" ? "text-sidebar-muted" : "text-muted-foreground")}>
          {tagline}
        </div>
      </div>
    </div>
  );
}
