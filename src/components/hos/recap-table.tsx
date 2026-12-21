import { formatCalendarDate, formatDuration, formatInTz } from "@/domain/format";
import type { CycleInfo } from "@/domain/hos";
import { cn } from "@/lib/utils";

const fmt = (min: number) => formatDuration(min);

/** Legend for ACTUAL vs PROJECTED rows (also used by the what-if panel). */
export function RecapLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)} data-testid="recap-legend">
      <span className="inline-flex items-center gap-1.5">
        <KindChip kind="actual" />
        from recorded duty events
      </span>
      <span className="inline-flex items-center gap-1.5">
        <KindChip kind="projected" />
        engine projection, assumes no further on-duty time
      </span>
    </div>
  );
}

export function KindChip({ kind }: { kind: "actual" | "projected" }) {
  return kind === "actual" ? (
    <span className="inline-flex h-5 items-center rounded-md bg-slate-800 px-1.5 text-[11px] font-semibold tracking-wide text-white uppercase">
      Actual
    </span>
  ) : (
    <span className="inline-flex h-5 items-center rounded-md border border-dashed border-sky-500 bg-sky-50 px-1.5 text-[11px] font-semibold tracking-wide text-sky-700 uppercase">
      Projected
    </span>
  );
}

/**
 * Daily recap: one ACTUAL row per carrier day of the cycle window
 * (`cycle.recap`), then one PROJECTED row per upcoming day start
 * (`cycle.projection`). Every value is an engine field.
 */
export function RecapTable({ cycle, timeZone }: { cycle: CycleInfo; timeZone: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap" data-testid="recap-table">
        <caption className="sr-only">
          Daily recap of on-duty time (actual) and projected cycle availability, times in {timeZone}
        </caption>
        <thead className="bg-muted/70 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Carrier day</th>
            <th className="px-3 py-2 text-left font-medium">Type</th>
            <th className="px-3 py-2 text-right font-medium">Driving</th>
            <th className="px-3 py-2 text-right font-medium">On duty (ND)</th>
            <th className="px-3 py-2 text-right font-medium">On-duty total</th>
            <th className="px-3 py-2 text-right font-medium">Counts toward cycle</th>
            <th className="px-3 py-2 text-right font-medium">Off + sleeper</th>
            <th className="px-3 py-2 text-right font-medium">Cycle available at day start</th>
          </tr>
        </thead>
        <tbody>
          {cycle.recap.map((r) => (
            <tr
              key={`a-${r.date}`}
              className={cn("border-t bg-card", r.isToday && "bg-blue-50/40")}
              data-kind="actual"
              data-date={r.date}
              data-on-duty-min={r.onDutyTotalMin}
              data-drive-min={r.driveMin}
            >
              <td className="px-3 py-2 whitespace-nowrap">
                <span className="font-medium">{formatCalendarDate(r.date, "weekday")}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {r.isToday ? "today, to now" : null}
                  {r.coverage === "none" ? "no log for this day" : r.coverage === "partial" ? "log starts mid-day" : null}
                  {r.isBeforeRestart ? "before the last 34-hour restart" : null}
                </span>
              </td>
              <td className="px-3 py-2">
                <KindChip kind="actual" />
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{fmt(r.driveMin)}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {fmt(r.onDutyNotDrivingMin)}
                {r.yardMoveMin > 0 ? <span className="block text-[11px] text-muted-foreground">incl. YM {fmt(r.yardMoveMin)}</span> : null}
              </td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(r.onDutyTotalMin)}</td>
              <td className={cn("px-3 py-2 text-right tabular-nums", r.countedOnDutyMin !== r.onDutyTotalMin && "text-muted-foreground")}>
                {fmt(r.countedOnDutyMin)}
              </td>
              <td className="px-3 py-2 text-right text-muted-foreground tabular-nums">
                {fmt(r.offDutyMin + r.sleeperMin)}
                {r.personalConveyanceMin > 0 ? <span className="block text-[11px]">incl. PC {fmt(r.personalConveyanceMin)}</span> : null}
              </td>
              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
            </tr>
          ))}
          {cycle.projection.map((p, i) => (
            <tr
              key={`p-${p.date}`}
              className={cn(
                "bg-[repeating-linear-gradient(135deg,var(--color-sky-50)_0,var(--color-sky-50)_6px,transparent_6px,transparent_12px)] text-sky-950 italic",
                i === 0 ? "border-t-2 border-dashed border-sky-400" : "border-t border-dashed border-sky-200",
              )}
              data-kind="projected"
              data-date={p.date}
              data-available-min={p.availableAtDayStartMin}
            >
              <td className="px-3 py-2 whitespace-nowrap not-italic">
                <span className="font-medium">{formatCalendarDate(p.date, "weekday")}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {i === 0 ? "tomorrow · " : ""}
                  starts {formatInTz(p.dayStartsAt, timeZone, "time")}
                </span>
              </td>
              <td className="px-3 py-2 not-italic">
                <KindChip kind="projected" />
              </td>
              <td className="px-3 py-2 text-right text-muted-foreground" colSpan={3}>
                assumed off duty
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {p.hoursRegainedAtDayStartMin > 0 ? `+${fmt(p.hoursRegainedAtDayStartMin)} regained` : "—"}
              </td>
              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
              <td className="px-3 py-2 text-right font-semibold not-italic tabular-nums">
                {fmt(p.availableAtDayStartMin)}
                {p.availableWithRestartMin > p.availableAtDayStartMin ? (
                  <span className="block text-[11px] font-normal text-muted-foreground italic">
                    {fmt(p.availableWithRestartMin)} with a 34-hour restart
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 bg-muted/40 text-sm">
          <tr>
            <td className="px-3 py-2 font-medium" colSpan={5}>
              Cycle window from {formatInTz(cycle.windowStart, timeZone, "short")}
              {cycle.lastRestartEndedAt ? ` · last 34-hour restart ended ${formatInTz(cycle.lastRestartEndedAt, timeZone, "short")}` : ""}
            </td>
            <td className="px-3 py-2 text-right font-semibold tabular-nums" data-testid="recap-used">
              {fmt(cycle.usedMin)} used
            </td>
            <td className="px-3 py-2" />
            <td className="px-3 py-2 text-right font-semibold tabular-nums" data-testid="recap-available">
              {fmt(cycle.remainingMin)} available now
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
