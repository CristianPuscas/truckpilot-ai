"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatCalendarDate, formatDuration, formatDurationClock, formatInTz, timeZoneAbbreviation } from "@/domain/format";
import { cn } from "@/lib/utils";

import { DUTY_HEX, DUTY_ROW_LABELS, SPECIAL_LABELS } from "./hos-format";
import { OriginBadge } from "./origin-badge";
import {
  buildDayTimeline,
  hourTicks,
  intervalOnDay,
  stepPath,
  TIMELINE_ROWS,
  type TimelineDay,
  type TimelineEvent,
  type TimelineSegment,
  type TimelineStatus,
} from "./timeline-geometry";

export type TimelineViolation = { startedAt: string; endedAt: string; label: string };

type DutyTimelineProps = {
  events: TimelineEvent[];
  /** Carrier 24-hour periods, oldest first. */
  days: TimelineDay[];
  /** Epoch ms of the calculation (the log ends here). */
  now: number;
  timeZone: string;
  /** Date (YYYY-MM-DD) shown first; defaults to the last day. */
  initialDate?: string;
  /** Engine violations, shaded on the grid. */
  violations?: TimelineViolation[];
  /**
   * Correction preview: a second event list drawn as a dashed line (e.g. the
   * original log while `events` holds the proposed one).
   */
  overlay?: { events: TimelineEvent[]; label: string };
  /** Label for the solid line when an overlay is shown. */
  primaryLabel?: string;
  /** Label for the day that contains `now` (e.g. "end of projection" in the what-if). */
  nowLabel?: string;
  className?: string;
};

// SVG coordinate system (scaled uniformly to the container width).
const LABEL_W = 40;
const GRID_W = 860;
const TOTAL_W = 60;
const HEADER_H = 22;
const ROW_H = 34;
const WIDTH = LABEL_W + GRID_W + TOTAL_W;
const GRID_H = ROW_H * TIMELINE_ROWS.length;
const HEIGHT = HEADER_H + GRID_H + 6;

const rowIndex = (s: TimelineStatus) => TIMELINE_ROWS.indexOf(s);
const rowY = (s: TimelineStatus) => HEADER_H + rowIndex(s) * ROW_H + ROW_H / 2;

export function DutyTimeline({
  events,
  days,
  now,
  timeZone,
  initialDate,
  violations = [],
  overlay,
  primaryLabel = "Log",
  nowLabel = "Today (to now)",
  className,
}: DutyTimelineProps) {
  const [index, setIndex] = useState(() => {
    const i = initialDate ? days.findIndex((d) => d.date === initialDate) : -1;
    return i >= 0 ? i : days.length - 1;
  });
  const [hover, setHover] = useState<TimelineSegment | null>(null);
  const day = days[Math.min(Math.max(index, 0), days.length - 1)];

  const model = useMemo(() => (day ? buildDayTimeline(events, day, now) : null), [events, day, now]);
  const overlayModel = useMemo(
    () => (day && overlay ? buildDayTimeline(overlay.events, day, now) : null),
    [overlay, day, now],
  );
  const ticks = useMemo(() => (day ? hourTicks(day, timeZone) : []), [day, timeZone]);

  if (!day || !model) {
    return (
      <div className={cn("rounded-lg border bg-card p-6 text-sm text-muted-foreground", className)}>
        No carrier days to show.
      </div>
    );
  }

  const hoursInDay = ticks.length - 1;
  const total = TIMELINE_ROWS.reduce((sum, s) => sum + model.totals[s], 0);
  const violationRects = violations
    .map((v) => ({ v, x: intervalOnDay(day, Date.parse(v.startedAt), Date.parse(v.endedAt)) }))
    .filter((r): r is { v: TimelineViolation; x: { x1: number; x2: number } } => r.x !== null);
  const isToday = day.endsAt > now && day.startsAt <= now;
  const abbr = timeZoneAbbreviation(day.startsAt, timeZone);

  return (
    <div className={cn("flex flex-col gap-3", className)} data-slot="duty-timeline" data-date={day.date}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Previous day"
            disabled={index <= 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Next day"
            disabled={index >= days.length - 1}
            onClick={() => setIndex((i) => Math.min(days.length - 1, i + 1))}
          >
            <ChevronRight />
          </Button>
          <div className="ml-2 flex flex-col">
            <span className="text-sm font-semibold" data-testid="timeline-day-title">
              {formatCalendarDate(day.date, "weekday")}
              {isToday ? <span className="ml-1.5 text-xs font-medium text-primary">{nowLabel}</span> : null}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatInTz(day.startsAt, timeZone, "short")} – {formatInTz(day.endsAt, timeZone, "short")} · Times in{" "}
              {timeZone} ({abbr})
              {model.dayLengthMin !== 1440 ? ` · ${model.dayLengthMin / 60}-hour day (DST)` : ""}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Log day">
          {days.map((d, i) => (
            <button
              key={d.date}
              type="button"
              role="tab"
              aria-selected={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                "h-7 rounded-md border px-2 text-xs font-medium tabular-nums transition-colors",
                i === index
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {formatCalendarDate(d.date, "weekday").replace(",", "")}
            </button>
          ))}
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label={`Duty status grid for ${formatCalendarDate(day.date, "long")}: ${TIMELINE_ROWS.map(
            (s) => `${DUTY_ROW_LABELS[s].long} ${formatDuration(model.totals[s])}`,
          ).join(", ")}`}
          onMouseLeave={() => setHover(null)}
        >
          {/* Row bands and labels */}
          {TIMELINE_ROWS.map((s, i) => (
            <g key={s}>
              <rect
                x={LABEL_W}
                y={HEADER_H + i * ROW_H}
                width={GRID_W}
                height={ROW_H}
                fill={i % 2 === 0 ? "#f8fafc" : "#ffffff"}
              />
              <text
                x={LABEL_W - 8}
                y={HEADER_H + i * ROW_H + ROW_H / 2 + 4}
                textAnchor="end"
                fontSize="13"
                fontWeight={600}
                fill={DUTY_HEX[s]}
              >
                {DUTY_ROW_LABELS[s].short}
              </text>
              <text
                x={LABEL_W + GRID_W + 10}
                y={HEADER_H + i * ROW_H + ROW_H / 2 + 4}
                fontSize="14"
                fontWeight={600}
                fill="#0f172a"
                className="tabular-nums"
                data-testid={`timeline-total-${s}`}
                data-minutes={model.totals[s]}
              >
                {formatDurationClock(model.totals[s])}
              </text>
            </g>
          ))}

          {/* Unknown (before the first event) and future (after now) */}
          {model.coveredFrom > 0 ? (
            <rect
              x={LABEL_W}
              y={HEADER_H}
              width={model.coveredFrom * GRID_W}
              height={GRID_H}
              fill="url(#tp-hatch)"
            />
          ) : null}
          {model.coveredTo < 1 ? (
            <rect
              x={LABEL_W + model.coveredTo * GRID_W}
              y={HEADER_H}
              width={(1 - model.coveredTo) * GRID_W}
              height={GRID_H}
              fill="url(#tp-hatch)"
            />
          ) : null}
          <defs>
            <pattern id="tp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#f1f5f9" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e2e8f0" strokeWidth="2" />
            </pattern>
          </defs>

          {/* Violations */}
          {violationRects.map(({ v, x }, i) => (
            <rect
              key={`${v.startedAt}-${i}`}
              x={LABEL_W + x.x1 * GRID_W}
              y={HEADER_H}
              width={Math.max(1.5, (x.x2 - x.x1) * GRID_W)}
              height={GRID_H}
              fill="#dc2626"
              fillOpacity={0.14}
              stroke="#dc2626"
              strokeOpacity={0.5}
              strokeWidth={0.75}
              data-testid="timeline-violation"
            >
              <title>{v.label}</title>
            </rect>
          ))}

          {/* Hour lines, 15-minute ticks and labels */}
          {ticks.map((t, i) => {
            const x = LABEL_W + t.x * GRID_W;
            return (
              <g key={i}>
                <line x1={x} y1={HEADER_H} x2={x} y2={HEADER_H + GRID_H} stroke="#cbd5e1" strokeWidth={0.75} />
                <text x={x} y={HEADER_H - 7} textAnchor="middle" fontSize="12" fill="#64748b">
                  {t.label}
                </text>
                {i < hoursInDay
                  ? [1, 2, 3].map((q) => {
                      const qx = x + (q / 4) * (GRID_W / hoursInDay);
                      const len = q === 2 ? 9 : 5;
                      return TIMELINE_ROWS.map((_, r) => (
                        <line
                          key={`${q}-${r}`}
                          x1={qx}
                          x2={qx}
                          y1={HEADER_H + r * ROW_H}
                          y2={HEADER_H + r * ROW_H + len}
                          stroke="#cbd5e1"
                          strokeWidth={0.75}
                        />
                      ));
                    })
                  : null}
              </g>
            );
          })}
          {TIMELINE_ROWS.map((_, i) => (
            <line
              key={i}
              x1={LABEL_W}
              x2={LABEL_W + GRID_W}
              y1={HEADER_H + i * ROW_H}
              y2={HEADER_H + i * ROW_H}
              stroke="#cbd5e1"
              strokeWidth={0.75}
            />
          ))}
          <rect x={LABEL_W} y={HEADER_H} width={GRID_W} height={GRID_H} fill="none" stroke="#94a3b8" strokeWidth={1} />

          {/* Status bands (colour per row) */}
          {model.segments.map((s, i) => (
            <rect
              key={`band-${i}`}
              x={LABEL_W + s.x1 * GRID_W}
              y={HEADER_H + rowIndex(s.status) * ROW_H + 8}
              width={Math.max(0.5, (s.x2 - s.x1) * GRID_W)}
              height={ROW_H - 16}
              fill={DUTY_HEX[s.status]}
              fillOpacity={hover === s ? 0.45 : 0.22}
              rx={1.5}
            />
          ))}

          {/* Overlay (dashed) and the step line */}
          {overlayModel ? (
            <path
              d={stepPath(overlayModel.segments, GRID_W, rowY)}
              transform={`translate(${LABEL_W} 0)`}
              fill="none"
              stroke="#ea580c"
              strokeWidth={2}
              strokeDasharray="5 4"
              strokeLinejoin="round"
              data-testid="timeline-overlay"
            />
          ) : null}
          <path
            d={stepPath(model.segments, GRID_W, rowY)}
            transform={`translate(${LABEL_W} 0)`}
            fill="none"
            stroke="#0f172a"
            strokeWidth={2}
            strokeLinejoin="round"
            data-testid="timeline-path"
          />
          {model.segments.length > 0 && model.segments.at(-1)!.ongoing ? (
            <circle
              cx={LABEL_W + model.segments.at(-1)!.x2 * GRID_W}
              cy={rowY(model.segments.at(-1)!.status)}
              r={3.5}
              fill="#2563eb"
              stroke="#fff"
              strokeWidth={1.5}
            >
              <title>Now</title>
            </circle>
          ) : null}

          {/* Hover targets */}
          {model.segments.map((s, i) => (
            <rect
              key={`hit-${i}`}
              x={LABEL_W + s.x1 * GRID_W}
              y={HEADER_H + rowIndex(s.status) * ROW_H}
              width={Math.max(4, (s.x2 - s.x1) * GRID_W)}
              height={ROW_H}
              fill="transparent"
              tabIndex={0}
              aria-label={`${DUTY_ROW_LABELS[s.status].long} ${formatInTz(s.start, timeZone, "time")} to ${formatInTz(s.end, timeZone, "time")}`}
              onMouseEnter={() => setHover(s)}
              onFocus={() => setHover(s)}
              onBlur={() => setHover(null)}
              className="cursor-default outline-none focus:stroke-primary"
            />
          ))}

          <text
            x={LABEL_W + GRID_W + 10}
            y={HEADER_H - 7}
            fontSize="12"
            fill="#64748b"
          >
            Total
          </text>
        </svg>

        {hover ? (
          <div
            className="pointer-events-none absolute top-0 z-10 w-64 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-md border bg-popover p-2.5 text-xs shadow-md"
            style={{
              left: `${Math.min(85, Math.max(15, ((LABEL_W + ((hover.x1 + hover.x2) / 2) * GRID_W) / WIDTH) * 100))}%`,
            }}
            role="status"
            data-testid="timeline-hover"
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-1">
              <StatusBadge domain="duty" value={hover.status} />
              {hover.special !== "none" ? (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{SPECIAL_LABELS[hover.special]}</span>
              ) : null}
              {hover.event.origin ? <OriginBadge origin={hover.event.origin} /> : null}
            </div>
            <div className="tabular-nums">
              {formatInTz(hover.start, timeZone, "short")} – {hover.ongoing ? "now" : formatInTz(hover.end, timeZone, "time")}
              <span className="text-muted-foreground"> · {formatDuration((hover.end - hover.start) / 60_000)} on this day</span>
            </div>
            {hover.event.startedAt < day.startsAt ? (
              <div className="text-muted-foreground">
                Started {formatInTz(hover.event.startedAt, timeZone, "short")}
              </div>
            ) : null}
            {hover.event.locationText ? <div className="truncate">{hover.event.locationText}</div> : null}
            {hover.event.notes ? <div className="line-clamp-2 text-muted-foreground">{hover.event.notes}</div> : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {TIMELINE_ROWS.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: DUTY_HEX[s] }} aria-hidden />
            {DUTY_ROW_LABELS[s].long}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border border-red-400 bg-red-100" aria-hidden />
          Violation (engine)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-slate-200" aria-hidden />
          No log (before first event / after now)
        </span>
        {overlay ? (
          <span className="inline-flex items-center gap-1.5">
            <svg width="22" height="6" aria-hidden>
              <line x1="0" y1="3" x2="22" y2="3" stroke="#ea580c" strokeWidth="2" strokeDasharray="5 4" />
            </svg>
            {overlay.label}
            <svg width="22" height="6" aria-hidden className="ml-2">
              <line x1="0" y1="3" x2="22" y2="3" stroke="#0f172a" strokeWidth="2" />
            </svg>
            {primaryLabel}
          </span>
        ) : null}
        <span className="ml-auto tabular-nums" data-testid="timeline-total-all" data-minutes={total}>
          Day total {formatDurationClock(total)} of {formatDurationClock(model.dayLengthMin)}
        </span>
      </div>

      <details className="rounded-md border bg-card text-sm">
        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
          View as table
        </summary>
        <div className="overflow-x-auto border-t">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">
              Duty statuses for {formatCalendarDate(day.date, "long")}, times in {timeZone}
            </caption>
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-medium">Status</th>
                <th className="px-3 py-1.5 font-medium">From</th>
                <th className="px-3 py-1.5 font-medium">To</th>
                <th className="px-3 py-1.5 font-medium">Duration</th>
                <th className="px-3 py-1.5 font-medium">Origin</th>
                <th className="px-3 py-1.5 font-medium">Location / notes</th>
              </tr>
            </thead>
            <tbody>
              {model.segments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-3 text-muted-foreground">
                    No duty status is known for this day.
                  </td>
                </tr>
              ) : (
                model.segments.map((s, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-1.5">
                      {DUTY_ROW_LABELS[s.status].long}
                      {s.special !== "none" ? ` (${SPECIAL_LABELS[s.special]})` : ""}
                    </td>
                    <td className="px-3 py-1.5 tabular-nums">{formatInTz(s.start, timeZone, "time")}</td>
                    <td className="px-3 py-1.5 tabular-nums">{s.ongoing ? "now" : formatInTz(s.end, timeZone, "time")}</td>
                    <td className="px-3 py-1.5 tabular-nums">{formatDuration((s.end - s.start) / 60_000)}</td>
                    <td className="px-3 py-1.5">{s.event.origin ?? "—"}</td>
                    <td className="px-3 py-1.5">{[s.event.locationText, s.event.notes].filter(Boolean).join(" · ") || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="border-t bg-muted/40">
              <tr>
                <td colSpan={6} className="px-3 py-1.5 tabular-nums">
                  {TIMELINE_ROWS.map((s) => `${DUTY_ROW_LABELS[s].short} ${formatDurationClock(model.totals[s])}`).join(" · ")}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </details>
    </div>
  );
}
