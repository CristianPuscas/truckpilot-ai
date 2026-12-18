import "server-only";

import { z } from "zod";

import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in user's own notifications (RLS: recipient_id = auth.uid()).
 * Plan §2.2 `notifications`, §4.4 "Important notifications".
 */

export const NOTIFICATION_TYPES = [
  "hos_warning",
  "hos_violation",
  "document_expiring",
  "cdl_expiring",
  "correction_requested",
  "correction_reviewed",
  "load_status",
  "safety_review_assigned",
  "system",
] as const;

const notificationSchema = z.object({
  id: z.string(),
  type: z.enum(NOTIFICATION_TYPES).or(z.string()),
  severity: z.enum(["info", "warning", "critical"]),
  title: z.string(),
  body: z.string().nullable(),
  link_path: z.string().nullable(),
  created_at: z.string(),
  read_at: z.string().nullable(),
});

export type NotificationItem = {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  linkPath: string | null;
  createdAt: string;
  readAt: string | null;
};

const COLUMNS = "id, type, severity, title, body, link_path, created_at, read_at";

function toItem(row: z.infer<typeof notificationSchema>): NotificationItem {
  // Only same-origin, absolute app paths are rendered as links.
  const safeLink =
    row.link_path && /^\/[^/\\]/.test(row.link_path) ? row.link_path : null;
  return {
    id: row.id,
    type: row.type,
    severity: row.severity,
    title: row.title,
    body: row.body,
    linkPath: safeLink,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/** Bell popover: latest notifications plus the unread count. */
export async function getNotificationsSummary(limit = 8): Promise<{
  items: NotificationItem[];
  unreadCount: number;
}> {
  const staff = await requireStaff();
  const supabase = await createClient();

  const [list, unread] = await Promise.all([
    supabase
      .from("notifications")
      .select(COLUMNS)
      .eq("recipient_id", staff.userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", staff.userId)
      .is("read_at", null),
  ]);

  if (list.error) throw new Error(`notifications: ${list.error.message}`);
  if (unread.error) throw new Error(`notifications count: ${unread.error.message}`);

  const items = z.array(notificationSchema).parse(list.data ?? []).map(toItem);
  return { items, unreadCount: unread.count ?? 0 };
}

/** Dashboard widget: unread warning/critical notifications, newest first (§4.4). */
export async function getImportantNotifications(limit = 5): Promise<NotificationItem[]> {
  const staff = await requireStaff();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("notifications")
    .select(COLUMNS)
    .eq("recipient_id", staff.userId)
    .is("read_at", null)
    .in("severity", ["warning", "critical"])
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw new Error(`important notifications: ${error.message}`);
  return z.array(notificationSchema).parse(data ?? []).map(toItem);
}
