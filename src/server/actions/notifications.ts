"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, type ActionResult } from "@/lib/utils/action-result";

/**
 * Notification read-state mutations. RLS + the guard trigger only let a
 * recipient change `read_at` on their own rows; we also filter by recipient.
 */

const idSchema = z.uuid();

export async function markNotificationRead(id: string): Promise<ActionResult> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;

  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return fail("VALIDATION", "Invalid notification id.");

  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", parsed.data)
    .eq("recipient_id", auth.staff.userId)
    .is("read_at", null);

  if (error) return fail("UNKNOWN", "Couldn't update the notification. Try again.");
  refresh();
  return ok();
}

export async function markAllNotificationsRead(): Promise<ActionResult<{ count: number }>> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", auth.staff.userId)
    .is("read_at", null)
    .select("id");

  if (error) return fail("UNKNOWN", "Couldn't mark notifications as read. Try again.");
  refresh();
  return ok({ count: data?.length ?? 0 });
}
