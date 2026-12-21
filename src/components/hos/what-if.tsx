"use client";

import { FlaskConical, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCalendarDate, formatDuration, formatInTz } from "@/domain/format";
import { cn } from "@/lib/utils";
import { runHosWhatIf } from "@/server/actions/hos-what-if";

import { DutyTimeline } from "./duty-timeline";
import { VIOLATION_LABELS } from "./hos-violations-list";
import { KindChip } from "./recap-table";
import type { WhatIfResult } from "./types";

type WhatIfProps = {
  driverId: string;
  timeZone: string;
  /** Driver-local defaults/limits (YYYY-MM-DD). */
  defaultDate: string;
  minDate: string;
  maxDate: string;
};

const STATUS_LABEL = { on_duty_not_driving: "On duty (not driving)", driving: "Driving" } as const;

/**
 * "What-if" projection: adds N hours on duty (or driving) at a local date/time,
 * runs the engine server-side on a cloned event list and shows the effect.
 * Read-only: nothing is saved.
 */
export function WhatIf({ driverId, timeZone, defaultDate, minDate, maxDate }: WhatIfProps) {
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState("08:00");
  const [hours, setHours] = useState("10");
  const [status, setStatus] = useState<"on_duty_not_driving" | "driving">("on_duty_not_driving");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await runHosWhatIf({ driverId, date, startTime, hours, status });
      if (!res.ok) {
        setErrors(res.error.fieldErrors ?? {});
        toast.error(res.error.message);
        return;
      }
      setErrors({});
      setResult(res.data);
    });
  }

  const fieldError = (k: string) =>
    errors[k]?.length ? <p className="text-xs text-destructive">{errors[k]![0]}</p> : null;

  return (
    <div className="flex flex-col gap-4" data-testid="what-if">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3" aria-label="What-if projection">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="whatif-hours">Add hours</Label>
          <Input
            id="whatif-hours"
            type="number"
            inputMode="decimal"
            min={0.25}
            max={24}
            step={0.25}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className="w-24 bg-card tabular-nums"
            aria-invalid={Boolean(errors.hours)}
          />
          {fieldError("hours")}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="whatif-status">as</Label>
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger id="whatif-status" className="w-52 bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="on_duty_not_driving">{STATUS_LABEL.on_duty_not_driving}</SelectItem>
              <SelectItem value="driving">{STATUS_LABEL.driving}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="whatif-date">on</Label>
          <Input
            id="whatif-date"
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => setDate(e.target.value)}
            className="w-40 bg-card"
            aria-invalid={Boolean(errors.date)}
          />
          {fieldError("date")}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="whatif-time">starting</Label>
          <Input
            id="whatif-time"
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="w-32 bg-card tabular-nums"
            aria-invalid={Boolean(errors.startTime)}
          />
          {fieldError("startTime")}
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <FlaskConical aria-hidden />}
          Run projection
        </Button>
        <span className="text-xs text-muted-foreground">Local time in {timeZone}. Read-only: nothing is saved.</span>
      </form>

      {result ? <WhatIfOutcome result={result} /> : null}
    </div>
  );
}

function Delta({ before, after, invert = false }: { before: number; after: number; invert?: boolean }) {
  const d = after - before;
  if (d === 0) return <span className="text-muted-foreground">no change</span>;
  const worse = invert ? d > 0 : d < 0;
  return (
    <span className={cn("font-medium", worse ? "text-red-700" : "text-green-700")}>
      {d > 0 ? "+" : "−"}
      {formatDuration(Math.abs(d))}
    </span>
  );
}

function WhatIfOutcome({ result }: { result: WhatIfResult }) {
  const tz = result.timezone;
  const { baseline: b, projected: p } = result;
  const rows: Array<{ label: string; before: number; after: number; invert?: boolean }> = [
    { label: "Cycle used", before: b.cycleUsedMin, after: p.cycleUsedMin, invert: true },
    { label: "Cycle available", before: b.clocks.cycleRemainingMin, after: p.clocks.cycleRemainingMin },
    { label: "Driving available", before: b.clocks.availableDrivingNowMin, after: p.clocks.availableDrivingNowMin },
    { label: "Drive (11-hour) remaining", before: b.clocks.driveRemainingMin, after: p.clocks.driveRemainingMin },
    { label: "Shift (14-hour) remaining", before: b.clocks.shiftRemainingMin, after: p.clocks.shiftRemainingMin },
  ];
  const byDate = new Map(b.projection.map((r) => [r.date, r]));

  return (
    <div
      className="flex flex-col gap-4 rounded-lg border-2 border-dashed border-sky-400 bg-sky-50/40 p-4"
      data-testid="what-if-result"
      role="region"
      aria-label="What-if projection result"
    >
      <div className="flex flex-wrap items-center gap-2">
        <KindChip kind="projected" />
        <span className="text-sm font-semibold">
          What-if: {formatDuration(result.block.hours * 60)} {STATUS_LABEL[result.block.status].toLowerCase()},{" "}
          {formatInTz(result.block.startsAt, tz, "short")} – {formatInTz(result.block.endsAt, tz, "time")}
        </span>
        <span className="text-xs text-muted-foreground">
          Evaluated at {formatInTz(p.evaluatedAt, tz, "short")} ({tz}). Not saved — recorded duty events are unchanged.
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm" data-testid="what-if-compare">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">At {formatInTz(p.evaluatedAt, tz, "short")}</th>
                <th className="px-3 py-1.5 text-right font-medium">Without</th>
                <th className="px-3 py-1.5 text-right font-medium">With what-if</th>
                <th className="px-3 py-1.5 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-t">
                  <td className="px-3 py-1.5">{r.label}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatDuration(r.before)}</td>
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{formatDuration(r.after)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    <Delta before={r.before} after={r.after} invert={r.invert} />
                  </td>
                </tr>
              ))}
              <tr className="border-t">
                <td className="px-3 py-1.5">Alert</td>
                <td className="px-3 py-1.5 text-right">
                  <StatusBadge domain="hosAlert" value={b.alertLevel} />
                </td>
                <td className="px-3 py-1.5 text-right">
                  <StatusBadge domain="hosAlert" value={p.alertLevel} />
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm" data-testid="what-if-projection">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 text-left font-medium">Cycle available at day start</th>
                <th className="px-3 py-1.5 text-right font-medium">Without</th>
                <th className="px-3 py-1.5 text-right font-medium">With what-if</th>
                <th className="px-3 py-1.5 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {p.projection.map((r) => {
                const base = byDate.get(r.date);
                return (
                  <tr key={r.date} className="border-t border-dashed italic">
                    <td className="px-3 py-1.5 not-italic">{formatCalendarDate(r.date, "weekday")}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{base ? formatDuration(base.availableAtDayStartMin) : "—"}</td>
                    <td className="px-3 py-1.5 text-right font-medium tabular-nums">{formatDuration(r.availableAtDayStartMin)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {base ? <Delta before={base.availableAtDayStartMin} after={r.availableAtDayStartMin} /> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {result.newViolations.length > 0 ? (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="what-if-violations">
          <p className="font-medium">This plan would create {result.newViolations.length} violation(s):</p>
          <ul className="mt-1 list-disc pl-5">
            {result.newViolations.map((v) => (
              <li key={`${v.rule}-${v.startedAt}`}>
                {VIOLATION_LABELS[v.rule]} — over by {formatDuration(v.overByMin)} from {formatInTz(v.startedAt, tz, "short")} ({v.cfr})
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-green-800">The engine finds no new violation in this plan.</p>
      )}

      <div className="rounded-md border bg-card p-3">
        <DutyTimeline
          key={`${result.block.startsAt}-${result.block.hours}-${result.block.status}`}
          events={result.timeline.events}
          days={result.timeline.days}
          now={result.timeline.now}
          timeZone={tz}
          initialDate={result.timeline.initialDate}
          overlay={{ events: result.timeline.baseEvents, label: "Recorded log" }}
          primaryLabel="With what-if (projection)"
          nowLabel="Projection ends here"
          violations={result.newViolations.map((v) => ({
            startedAt: v.startedAt,
            endedAt: v.endedAt,
            label: `${VIOLATION_LABELS[v.rule]} (projection)`,
          }))}
        />
      </div>

      <ul className="list-disc pl-5 text-xs text-muted-foreground">
        {result.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  );
}
