import type { NextRequest } from "next/server";

import { CSV_BOM, CSV_EOL, csvLines } from "@/domain/format/csv";
import { isReportSlug, REPORTS } from "@/domain/reports/catalog";
import { csvColumns } from "@/domain/reports/table";
import { logAuditEvent } from "@/lib/auth/audit";
import { can } from "@/lib/auth/permissions";
import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { reportRangeSchema } from "@/lib/validation/reports";
import { loadReport } from "@/server/queries/reports";

/**
 * GET /reports/{report}/export?from=YYYY-MM-DD&to=YYYY-MM-DD[&table=id]
 *
 * CSV export of one report table (§7 PHASE 5). Requires the report's permission.
 * A signed-out browser never reaches this handler: the Proxy redirects it (307) to
 * /login?next=… first, and answers 403 itself for a role without the report's path.
 * The 401 / 403 below are defense in depth (e.g. a session that expires between the
 * Proxy and the handler, or a role change). Renders the same table model as the page, streams `text/csv`
 * (UTF-8 with BOM for Excel, CRLF records, RFC 4180 escaping and formula-
 * injection neutralizing in domain/format/csv.ts) and is audited
 * `report.exported`.
 */

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

function plain(status: number, message: string) {
  return new Response(message, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  if (!isReportSlug(report)) return plain(404, "Report not found.");
  const definition = REPORTS[report];

  const auth = await authorizeAction();
  if (!auth.ok) return plain(401, "Sign in to export reports.");
  if (!can(auth.staff.role, definition.permission)) {
    return plain(403, "You don't have permission to export this report.");
  }

  const sp = request.nextUrl.searchParams;
  const parsed = reportRangeSchema(definition.maxDays).safeParse({ from: sp.get("from"), to: sp.get("to") });
  if (!parsed.success) return plain(400, parsed.error.issues[0]?.message ?? "Invalid date range.");
  const range = parsed.data;

  const data = await loadReport(report, range);
  const tableId = sp.get("table") ?? data.tables[0]?.id;
  const table = data.tables.find((t) => t.id === tableId);
  if (!table) return plain(400, "Unknown table for this report.");

  const supabase = await createClient();
  await logAuditEvent(supabase, "report.exported", {
    context: { report, table: table.id, from: range.from, to: range.to, rows: table.rows.length },
  });

  const lines = csvLines(csvColumns(table, data.timeZone), table.rows);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(CSV_BOM));
    },
    pull(controller) {
      // A few hundred lines per chunk keeps large exports streaming without one huge string.
      let chunk = "";
      for (let i = 0; i < 500; i++) {
        const next = lines.next();
        if (next.done) {
          if (chunk) controller.enqueue(encoder.encode(chunk));
          controller.close();
          return;
        }
        chunk += next.value + CSV_EOL;
      }
      controller.enqueue(encoder.encode(chunk));
    },
  });

  const suffix = table.id === data.tables[0]?.id ? "" : `-${table.id}`;
  const filename = `truckpilot-${report}${suffix}-${range.from}_to_${range.to}.csv`;
  return new Response(stream, {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
