"use server";

import { revalidatePath } from "next/cache";

import type { EldCommitResult, EldPreview, EldPreviewRow } from "@/components/hos/correction-types";
import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";
import {
  dutyEventFormSchema,
  resolveDutyEventTime,
  type DutyEventFormInput,
} from "@/lib/validation/duty-events";
import { ELD_IMPORT_LIMITS, parseEldCsv, type EldParsedRow } from "@/lib/validation/eld-import";
import { recomputeAfterWrite } from "@/server/services/hos";

/**
 * Duty-status event entry and ELD CSV import (ARCHITECTURE_PLAN §7 PHASE 3).
 * Admin and safety only (`duty_events.write`; RLS enforces the same). Events
 * are append-only: nothing here updates or deletes a duty event. After every
 * insert the HOS service recomputes the driver's snapshot.
 */

function revalidateHos(driverIds: readonly string[]) {
  revalidatePath("/hos");
  revalidatePath("/cycle");
  revalidatePath("/dashboard");
  for (const id of new Set(driverIds)) {
    revalidatePath(`/hos/${id}`);
    revalidatePath(`/drivers/${id}`);
  }
}

export type DutyEventSaved = {
  id: string;
  startedAt: string;
  /** The local time occurred twice (DST fall-back); the earlier instant was used. */
  ambiguousLocalTime: boolean;
  hos: { alertLevel: string; canDrive: boolean; headline: string } | null;
};

export async function addDutyEvent(input: DutyEventFormInput): Promise<ActionResult<DutyEventSaved>> {
  const auth = await authorizeAction("duty_events.write");
  if (!auth.ok) return auth;
  const parsed = dutyEventFormSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const { data: driver, error: driverError } = await supabase
    .from("drivers")
    .select("id, timezone, full_name")
    .eq("id", v.driverId)
    .maybeSingle();
  if (driverError) return dbFailure(driverError);
  if (!driver) return fail("NOT_FOUND", "Driver not found.");

  const time = resolveDutyEventTime(v.startedAtLocal, driver.timezone, Date.now());
  if (!time.ok) return fail("VALIDATION", time.message, { startedAtLocal: [time.message] });

  const { data: clash, error: clashError } = await supabase
    .from("v_duty_events_effective")
    .select("id")
    .eq("driver_id", v.driverId)
    .eq("started_at", time.iso)
    .limit(1);
  if (clashError) return dbFailure(clashError);
  if (clash?.length) {
    const msg = "Another event already starts at this exact time. Request a correction to change it instead.";
    return fail("CONFLICT", msg, { startedAtLocal: [msg] });
  }

  const { data, error } = await supabase
    .from("duty_status_events")
    .insert({
      driver_id: v.driverId,
      status: v.status,
      started_at: time.iso,
      origin: "manual",
      special_category: v.specialCategory,
      adverse_driving: v.adverseDriving,
      location_text: v.location,
      notes: v.notes,
      created_by: auth.staff.userId,
    })
    .select("id, started_at")
    .single();
  if (error) return dbFailure(error);

  const { computed } = await recomputeAfterWrite([v.driverId]);
  const r = computed[0]?.result;
  revalidateHos([v.driverId]);
  return ok({
    id: data.id,
    startedAt: data.started_at,
    ambiguousLocalTime: time.ambiguous,
    hos: r ? { alertLevel: r.alertLevel, canDrive: r.canDrive, headline: r.explain.headline } : null,
  });
}

// ---------------------------------------------------------------------------
// ELD CSV import
// ---------------------------------------------------------------------------

type EldImportInput = { csv: string; fileName?: string | null };

type Resolved = {
  preview: EldPreview;
  /** Valid rows with their driver ids (new + already imported). */
  rows: (EldParsedRow & { driverId: string })[];
};

function checkInput(input: EldImportInput): string | null {
  if (!input || typeof input.csv !== "string") return "Choose a CSV file to import.";
  // UTF-16 length ≥ UTF-8 bytes / 3: cheap guard before parsing; the parser checks bytes.
  if (input.csv.length > ELD_IMPORT_LIMITS.maxBytes) {
    return `The file is larger than ${ELD_IMPORT_LIMITS.maxBytes / 1024} KB. Split it into smaller files.`;
  }
  return null;
}

/** source_refs per lookup request (keeps the PostgREST URL short). */
const SOURCE_REF_CHUNK = 200;

async function resolveEldCsv(supabase: ServerSupabaseClient, csv: string): Promise<Resolved | { dbError: unknown }> {
  const parsed = parseEldCsv(csv, { nowMs: Date.now() });
  const preview: EldPreview = {
    fileErrors: parsed.fileErrors,
    totalRows: parsed.totalRows,
    newRows: 0,
    duplicateRows: 0,
    errorRows: 0,
    rows: [],
  };
  if (parsed.fileErrors.length) return { preview, rows: [] };

  const errorsByLine = new Map<number, string[]>();
  for (const e of parsed.errors) {
    const list = errorsByLine.get(e.line) ?? [];
    list.push(e.field === "row" ? e.message : `${e.field}: ${e.message}`);
    errorsByLine.set(e.line, list);
  }

  const codes = [...new Set(parsed.rows.map((r) => r.driverCode))];
  const drivers = new Map<string, { id: string; full_name: string; timezone: string }>();
  if (codes.length) {
    const { data, error } = await supabase
      .from("drivers")
      .select("id, driver_code, full_name, timezone")
      .in("driver_code", codes);
    if (error) return { dbError: error };
    for (const d of data ?? []) drivers.set(d.driver_code, d);
  }

  // Already-imported rows: looked up by (driver, source_ref) whatever their time, exactly
  // like the commit's ON CONFLICT (driver_id, source_ref) — preview and commit agree.
  const existing = new Set<string>();
  const ids = [...new Set([...drivers.values()].map((d) => d.id))];
  const refs = [...new Set(parsed.rows.map((r) => r.sourceRef))];
  for (let i = 0; ids.length && i < refs.length; i += SOURCE_REF_CHUNK) {
    const { data, error } = await supabase
      .from("duty_status_events")
      .select("driver_id, source_ref")
      .in("driver_id", ids)
      .in("source_ref", refs.slice(i, i + SOURCE_REF_CHUNK))
      .limit(20000);
    if (error) return { dbError: error };
    for (const e of data ?? []) existing.add(`${e.driver_id}\u0000${e.source_ref}`);
  }

  const rows: Resolved["rows"] = [];
  const out: EldPreviewRow[] = [];
  for (const r of parsed.rows) {
    const d = drivers.get(r.driverCode);
    const errs = errorsByLine.get(r.line) ?? [];
    if (!d) errs.push(`driver_code: No driver with code ${r.driverCode}`);
    const duplicate = d ? existing.has(`${d.id}\u0000${r.sourceRef}`) : false;
    out.push({
      line: r.line,
      driverCode: r.driverCode,
      driverName: d?.full_name ?? null,
      driverTimezone: d?.timezone ?? null,
      status: r.status,
      startedAt: r.startedAt,
      location: r.location,
      sourceRef: r.sourceRef,
      state: errs.length ? "error" : duplicate ? "duplicate" : "new",
      errors: errs,
    });
    if (d && !errs.length) rows.push({ ...r, driverId: d.id });
  }
  // Rows that failed parsing (no parsed row) still get a preview line with their raw ids.
  const parsedLines = new Set(parsed.rows.map((r) => r.line));
  const raw = new Map(parsed.invalidRows.map((r) => [r.line, r]));
  for (const [line, errs] of errorsByLine) {
    if (parsedLines.has(line)) continue;
    out.push({
      line,
      driverCode: raw.get(line)?.driverCode ?? "",
      driverName: null,
      driverTimezone: null,
      status: null,
      startedAt: null,
      location: null,
      sourceRef: raw.get(line)?.sourceRef ?? "",
      state: "error",
      errors: errs,
    });
  }
  out.sort((a, b) => a.line - b.line);
  preview.rows = out;
  preview.errorRows = out.filter((r) => r.state === "error").length;
  preview.duplicateRows = out.filter((r) => r.state === "duplicate").length;
  preview.newRows = out.filter((r) => r.state === "new").length;
  return { preview, rows };
}

/** Parses and validates an ELD CSV without writing anything. */
export async function previewEldImport(input: EldImportInput): Promise<ActionResult<EldPreview>> {
  const auth = await authorizeAction("duty_events.write");
  if (!auth.ok) return auth;
  const bad = checkInput(input);
  if (bad) return fail("VALIDATION", bad);
  const supabase = await createClient();
  const resolved = await resolveEldCsv(supabase, input.csv);
  if ("dbError" in resolved) return dbFailure(resolved.dbError);
  return ok(resolved.preview);
}

/**
 * Commits an ELD CSV: re-validates on the server, refuses when any row has an
 * error, then inserts atomically through `import_eld_duty_events` (origin
 * 'eld_import'; rows whose source_ref already exists are skipped).
 */
export async function commitEldImport(input: EldImportInput): Promise<ActionResult<EldCommitResult>> {
  const auth = await authorizeAction("duty_events.write");
  if (!auth.ok) return auth;
  const bad = checkInput(input);
  if (bad) return fail("VALIDATION", bad);
  const supabase = await createClient();
  const resolved = await resolveEldCsv(supabase, input.csv);
  if ("dbError" in resolved) return dbFailure(resolved.dbError);
  const { preview, rows } = resolved;
  if (preview.fileErrors.length) return fail("VALIDATION", preview.fileErrors[0]!);
  if (preview.errorRows > 0) {
    return fail(
      "VALIDATION",
      `${preview.errorRows} row${preview.errorRows === 1 ? " has" : "s have"} errors. Fix the file and preview it again; nothing was imported.`,
    );
  }
  if (!rows.length) return fail("VALIDATION", "The file has no rows to import.");

  const payload = rows.map((r) => ({
    row_no: r.line,
    driver_id: r.driverId,
    status: r.status,
    started_at: r.startedAt,
    location_text: r.location,
    source_ref: r.sourceRef,
  }));
  const { data, error } = await supabase.rpc("import_eld_duty_events", { p_rows: payload as unknown as Json });
  if (error) return dbFailure(error);
  const results = data ?? [];
  const insertedLines = new Set(results.filter((r) => r.inserted).map((r) => r.row_no));
  const inserted = insertedLines.size;
  const touched = [...new Set(rows.filter((r) => insertedLines.has(r.line)).map((r) => r.driverId))];

  await logAuditEvent(supabase, "duty_events.eld_imported", {
    table: "duty_status_events",
    context: {
      file_name: input.fileName?.slice(0, 200) ?? null,
      rows: rows.length,
      inserted,
      skipped: rows.length - inserted,
      drivers: touched.length,
    },
  });
  if (touched.length) await recomputeAfterWrite(touched);
  revalidateHos(touched);
  return ok({ inserted, skipped: rows.length - inserted, drivers: touched.length });
}
