import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS } from "./session";

/**
 * API helpers for the Phase 4 loads spec. Signs in as the admin through the
 * public API (RLS applies) with NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY.
 */
export async function adminApi(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Loads e2e needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  const api = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await api.auth.signInWithPassword({ email: E2E_USERS.admin!, password: E2E_PASSWORD! });
  if (error) throw new Error(`Loads e2e sign-in failed: ${error.message}`);
  return api;
}

/**
 * Leaves the database clean of anything the run made *active*. Loads cannot be
 * deleted by design (load_status_history is append-only and load_assignments
 * restrict their drivers/equipment), so QA-E2E rows are neutralised instead:
 *   - open QA loads (broker_reference QA-E2E-<tag>%) are cancelled (closes assignments);
 *   - the QA driver's equipment assignment is ended, the driver terminated;
 *   - the QA truck and trailer are retired.
 * Delivered/cancelled QA loads stay as history, like Phase 3's QA duty events.
 */
export async function neutraliseLoadsRun(api: SupabaseClient, prefix: string): Promise<void> {
  const like = `${prefix}%`;
  const check = (what: string, error: { message: string } | null) => {
    if (error) throw new Error(`Loads e2e cleanup (${what}): ${error.message}`);
  };

  const { data: loads, error: loadsError } = await api
    .from("loads")
    .select("id, status")
    .like("broker_reference", like);
  check("loads", loadsError);
  for (const l of loads ?? []) {
    if (["available", "assigned", "dispatched"].includes(l.status)) {
      check("cancel", (await api.rpc("change_load_status", { p_load_id: l.id, p_status: "cancelled", p_note: "QA e2e cleanup" })).error);
    } else if (["picked_up", "in_transit"].includes(l.status)) {
      for (const s of l.status === "picked_up" ? ["in_transit", "delivered"] : ["delivered"]) {
        check("deliver", (await api.rpc("change_load_status", { p_load_id: l.id, p_status: s, p_note: "QA e2e cleanup" })).error);
      }
    }
  }

  const { data: drivers } = await api.from("drivers").select("id").like("driver_code", like);
  for (const d of drivers ?? []) {
    check(
      "end assignment",
      (await api.from("driver_assignments").update({ effective_to: new Date().toISOString() }).eq("driver_id", d.id).is("effective_to", null))
        .error,
    );
    check(
      "terminate driver",
      (await api
        .from("drivers")
        .update({ employment_status: "terminated", termination_date: new Date().toISOString().slice(0, 10) })
        .eq("id", d.id)).error,
    );
  }
  check(
    "retire trucks",
    (await api.from("trucks").update({ status: "retired", status_reason: "QA e2e cleanup" }).like("unit_number", like)).error,
  );
  check(
    "retire trailers",
    (await api.from("trailers").update({ status: "retired", status_reason: "QA e2e cleanup" }).like("unit_number", like)).error,
  );
}

/** Calls a server action directly (as the browser would), returning the raw RSC response text. */
export async function callAction(page: Page, path: string, name: string, args: unknown[]): Promise<string> {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as {
    node: Record<string, { exportedName?: string }>;
  };
  const id = Object.entries(manifest.node).find(([, v]) => v.exportedName === name)?.[0];
  if (!id) throw new Error(`server action ${name} not found in the build manifest`);
  const res = await page.request.post(path, {
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component" },
    data: JSON.stringify(args),
  });
  return res.text();
}

/** "YYYY-MM-DDTHH:mm" in `timeZone`, `days` from now at `hour`:00. */
export function localAppointment(timeZone: string, days: number, hour: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${String(hour).padStart(2, "0")}:00`;
}
