"use client";

import { BellRing, Check, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import type { ActionResult } from "@/lib/utils/action-result";

export type ImportantNotificationView = {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  linkPath: string | null;
  /** Pre-formatted on the server in the home-terminal timezone. */
  when: string;
};

/** The user's unread warning/critical notifications (§4.4) with "mark as read". */
export function ImportantNotifications({
  items,
  markRead,
}: {
  items: ImportantNotificationView[];
  markRead: (id: string) => Promise<ActionResult>;
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const t = useT("dashboard");

  if (items.length === 0) {
    return (
      <EmptyState
        icon={BellRing}
        title={t("notifications.emptyTitle")}
        description={t("notifications.emptyDescription")}
      />
    );
  }

  return (
    <ul className="-my-1 divide-y">
      {items.map((n) => (
        <li key={n.id} className="flex gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <StatusBadge domain="notificationSeverity" value={n.severity} />
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{n.when}</span>
            </div>
            {n.linkPath ? (
              <Link href={n.linkPath} className="mt-1 block text-[13px] leading-snug font-medium hover:underline">
                {n.title}
              </Link>
            ) : (
              <p className="mt-1 text-[13px] leading-snug font-medium">{n.title}</p>
            )}
            {n.body ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</p> : null}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            aria-label={t("notifications.markReadLabel", { title: n.title })}
            title={t("notifications.markRead")}
            disabled={pendingId === n.id}
            onClick={() => {
              setPendingId(n.id);
              startTransition(async () => {
                const res = await markRead(n.id);
                if (!res.ok) toast.error(res.error.message);
                setPendingId(null);
              });
            }}
          >
            {pendingId === n.id ? <Loader2 className="animate-spin" /> : <Check />}
          </Button>
        </li>
      ))}
    </ul>
  );
}
