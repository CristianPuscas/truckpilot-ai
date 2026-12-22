"use client";

import { Bell, BellOff, CheckCheck, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/utils/action-result";
import { TONE_CLASSES, getStatusStyle } from "@/lib/utils/status-styles";

export type BellNotification = {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  linkPath: string | null;
  createdAt: string;
  readAt: string | null;
};

type NotificationsBellProps = {
  items: BellNotification[];
  unreadCount: number;
  markAllRead: () => Promise<ActionResult<{ count: number }>>;
  markRead: (id: string) => Promise<ActionResult>;
};

const POLL_MS = 60_000;

export function NotificationsBell({
  items,
  unreadCount,
  markAllRead,
  markRead,
}: NotificationsBellProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState(0); // set when the popover opens
  const t = useT("common");
  const format = useFormatter();

  // Poll for new notifications while the tab is visible (§6.4: every 60 s).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [router]);

  function handleMarkAll() {
    startTransition(async () => {
      const result = await markAllRead();
      if (!result.ok) toast.error(result.error.message);
    });
  }

  function handleOpen(item: BellNotification) {
    setOpen(false);
    if (!item.readAt) {
      startTransition(async () => {
        const result = await markRead(item.id);
        if (!result.ok) toast.error(result.error.message);
      });
    }
  }

  const badge = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setNow(Date.now());
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative text-muted-foreground hover:text-foreground"
          aria-label={
            unreadCount ? t("notifications.labelUnread", { count: unreadCount }) : t("notifications.title")
          }
        >
          <Bell className="size-[18px]" />
          {unreadCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-white tabular-nums ring-2 ring-card">
              {badge}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[360px] gap-0 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <p className="text-sm font-semibold">{t("notifications.title")}</p>
            <p className="text-xs text-muted-foreground">
              {unreadCount ? t("notifications.unread", { count: unreadCount }) : t("notifications.allCaughtUp")}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleMarkAll}
            disabled={pending || unreadCount === 0}
          >
            {pending ? <Loader2 className="animate-spin" /> : <CheckCheck />}
            {t("notifications.markAllRead")}
          </Button>
        </div>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <BellOff className="size-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">{t("notifications.emptyTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("notifications.emptyDescription")}</p>
          </div>
        ) : (
          <ScrollArea className="max-h-[420px]">
            <ul className="divide-y">
              {items.map((item) => {
                const tone = TONE_CLASSES[getStatusStyle("notificationSeverity", item.severity).tone];
                const content = (
                  <div className="flex gap-3 px-4 py-3">
                    <span
                      aria-hidden
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        item.readAt ? "bg-transparent ring-1 ring-border" : tone.dot,
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "text-sm leading-snug",
                          item.readAt ? "text-muted-foreground" : "font-medium text-foreground",
                        )}
                      >
                        {item.title}
                      </p>
                      {item.body ? (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {item.body}
                        </p>
                      ) : null}
                      <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        {format.relative(item.createdAt, now)}
                      </p>
                    </div>
                  </div>
                );
                return (
                  <li key={item.id}>
                    {item.linkPath ? (
                      <Link
                        href={item.linkPath}
                        onClick={() => handleOpen(item)}
                        className="block transition-colors hover:bg-muted/60"
                      >
                        {content}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpen(item)}
                        className="block w-full text-left transition-colors hover:bg-muted/60"
                      >
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function NotificationsBellSkeleton() {
  return (
    <Button variant="ghost" size="icon" disabled aria-hidden className="text-muted-foreground">
      <Bell className="size-[18px]" />
    </Button>
  );
}
