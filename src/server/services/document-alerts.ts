import "server-only";

import { cache } from "react";
import { z } from "zod";

import { getCurrentStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Document / CDL expiry notifications (ARCHITECTURE_PLAN §7 PHASE 4).
 *
 * Until the Phase 7 daily cron, the dashboard calls this on load. The work is
 * done by the `sync_document_expiry_alerts` RPC (SECURITY DEFINER), which:
 *  - reads `v_compliance_expirations` — the same view behind the dashboard's
 *    "expiring items" count — so alerts and the count can never disagree;
 *  - thresholds come from company settings (cdl_expiry_alert_days for driver CDLs,
 *    doc_expiry_alert_days for everything else);
 *  - fans out to active admin + safety users with a per-recipient dedupe key
 *    (subject + expiry date + state): one `*_expiring` notification when an item
 *    enters the window and one more when it expires; renewing re-arms it;
 *  - is bounded (500 items per run) and throttled (one run per 15 minutes).
 * Cached per request; never throws (a failure only logs).
 */

const resultSchema = z.object({ ran: z.boolean(), items: z.number(), created: z.number() });
export type DocumentAlertsResult = z.infer<typeof resultSchema>;

export const DOCUMENT_ALERTS_INTERVAL_MINUTES = 15;

export const ensureDocumentExpiryAlerts = cache(async (): Promise<DocumentAlertsResult | null> => {
  // Session + client outside the try: request-time APIs must be able to suspend /
  // bail out of prerendering normally (never swallow those).
  const staff = await getCurrentStaff();
  if (!staff) return null;
  const supabase = await createClient();
  try {
    const { data, error } = await supabase.rpc("sync_document_expiry_alerts", {
      p_min_interval_minutes: DOCUMENT_ALERTS_INTERVAL_MINUTES,
    });
    if (error) {
      console.warn(`[document-alerts] sync failed: ${error.code ?? ""} ${error.message}`);
      return null;
    }
    const parsed = resultSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch (err) {
    console.warn("[document-alerts] sync failed", err);
    return null;
  }
});
