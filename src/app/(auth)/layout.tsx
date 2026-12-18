import { Clock, Route, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

import { LogoMark, Wordmark } from "./_components/logo-mark";

const HIGHLIGHTS = [
  {
    icon: Clock,
    title: "Hours of Service, computed",
    body: "11/14-hour, 30-minute break and 60/70-hour cycle clocks for every driver.",
  },
  {
    icon: Route,
    title: "Dispatch with context",
    body: "Assign loads knowing who is available, on a break or close to the limit.",
  },
  {
    icon: ShieldCheck,
    title: "Audit-ready compliance",
    body: "Append-only logs, reviewed corrections and expiring-document alerts.",
  },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-sidebar text-sidebar-foreground lg:flex lg:flex-col">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage: "radial-gradient(ellipse 80% 70% at 30% 40%, #000 30%, transparent 100%)",
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 -left-32 size-[560px] rounded-full bg-blue-600/25 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -bottom-48 size-[520px] rounded-full bg-sky-500/10 blur-3xl"
        />
        <svg
          aria-hidden
          viewBox="0 0 600 400"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] w-full opacity-40"
        >
          <defs>
            <linearGradient id="auth-road" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3B82F6" stopOpacity="0" />
              <stop offset="1" stopColor="#3B82F6" stopOpacity="0.55" />
            </linearGradient>
          </defs>
          <path d="M270 0 L120 400 M330 0 L480 400" stroke="url(#auth-road)" strokeWidth="2" fill="none" />
          <path d="M300 40 V400" stroke="url(#auth-road)" strokeWidth="2" strokeDasharray="14 18" fill="none" />
        </svg>

        <div className="relative z-10 flex flex-1 flex-col justify-between p-10 xl:p-14">
          <Wordmark tone="light" />

          <div className="max-w-lg space-y-10">
            <div className="space-y-4">
              <p className="text-xs font-medium tracking-[0.18em] text-blue-300/90 uppercase">
                Internal operations system
              </p>
              <h2 className="text-3xl leading-tight font-semibold tracking-tight text-white xl:text-[2.1rem]">
                One cockpit for dispatch, Hours of Service and DOT compliance.
              </h2>
              <p className="text-sm leading-relaxed text-sidebar-muted">
                Built for the people who keep the fleet moving: dispatchers, safety and
                operations leadership.
              </p>
            </div>

            <ul className="space-y-5">
              {HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-4">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] ring-1 ring-white/10">
                    <Icon className="size-[18px] text-blue-300" aria-hidden />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-white">{title}</p>
                    <p className="text-[13px] leading-relaxed text-sidebar-muted">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-sidebar-muted">
            Authorized personnel only. Activity is logged for compliance.
          </p>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex min-h-svh flex-col bg-background">
        <div className="flex items-center justify-between px-6 pt-6 lg:hidden">
          <div className="flex items-center gap-2.5">
            <LogoMark className="size-8" />
            <span className="text-sm font-semibold tracking-tight">
              TruckPilot <span className="text-primary">AI</span>
            </span>
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center px-6 py-12 sm:px-10">
          <div className="w-full max-w-[400px]">{children}</div>
        </div>
        <footer className="px-6 pb-6 text-center text-xs text-muted-foreground sm:px-10 lg:text-left">
          Need access? Ask an administrator to invite you.
        </footer>
      </main>
    </div>
  );
}
