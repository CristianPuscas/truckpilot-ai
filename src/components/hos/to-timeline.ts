import type { HosViolation } from "@/domain/hos";

import type { TimelineViolation } from "./duty-timeline";
import { VIOLATION_LABELS } from "./hos-violations-list";
import type { TimelineEvent } from "./timeline-geometry";
import type { HosEvent } from "./types";

/** HosEvent (ISO) → TimelineEvent (epoch ms) for DutyTimeline. */
export function toTimelineEvents(events: readonly HosEvent[]): TimelineEvent[] {
  return events.map((e) => ({
    id: e.id,
    status: e.status,
    startedAt: Date.parse(e.startedAt),
    specialCategory: e.specialCategory,
    origin: e.origin,
    locationText: e.locationText,
    notes: e.notes,
  }));
}

export function toTimelineViolations(violations: readonly HosViolation[]): TimelineViolation[] {
  return violations.map((v) => ({
    startedAt: v.startedAt,
    endedAt: v.endedAt,
    label: `${VIOLATION_LABELS[v.rule]} (${v.cfr})${v.provisional ? " — provisional" : ""}`,
  }));
}
