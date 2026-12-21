/**
 * Step 1 of the algorithm (ARCHITECTURE_PLAN §5.3): validate, sort, de-duplicate,
 * drop future events, map special categories, and build contiguous segments
 * `[start, end)` that end at `now`. Never throws on data; problems become
 * DataQualityIssues.
 */
import type { DataQualityIssue, DutyEventInput, DutyStatus, SpecialCategory } from "./types";

export interface Segment {
  start: number;
  end: number;
  /** Status used by the rules (after PC/YM mapping). */
  status: DutyStatus;
  /** As entered (for recap and review flags). */
  special: SpecialCategory;
  /** Adverse flag, kept only on driving segments. */
  adverse: boolean;
  eventIds: string[];
}

export interface NormalizedLog {
  segments: Segment[];
  issues: DataQualityIssue[];
  /** Start of the first kept event, or null when there are none. */
  firstStart: number | null;
}

const STATUSES: ReadonlySet<string> = new Set(["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"]);
const SPECIALS: ReadonlySet<string> = new Set(["none", "personal_conveyance", "yard_move"]);

interface CleanEvent {
  id: string;
  status: DutyStatus;
  startedAt: number;
  special: SpecialCategory;
  adverse: boolean;
}

function compareEvents(a: CleanEvent, b: CleanEvent): number {
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  if (a.status !== b.status) return a.status < b.status ? -1 : 1;
  if (a.special !== b.special) return a.special < b.special ? -1 : 1;
  return Number(a.adverse) - Number(b.adverse);
}

function sameContent(a: CleanEvent, b: CleanEvent): boolean {
  return a.startedAt === b.startedAt && a.status === b.status && a.special === b.special && a.adverse === b.adverse;
}

/** Canonical, order-independent list of valid events (used by the input hash too). */
export function cleanEvents(events: readonly DutyEventInput[]): { events: CleanEvent[]; issues: DataQualityIssue[] } {
  const issues: DataQualityIssue[] = [];
  const valid: CleanEvent[] = [];
  const invalidIds: string[] = [];

  for (const raw of events) {
    const e = raw as Partial<DutyEventInput> | null | undefined;
    if (
      !e ||
      typeof e.id !== "string" ||
      e.id.length === 0 ||
      typeof e.status !== "string" ||
      !STATUSES.has(e.status) ||
      typeof e.startedAt !== "number" ||
      !Number.isFinite(e.startedAt) ||
      (e.specialCategory !== undefined && !SPECIALS.has(e.specialCategory))
    ) {
      invalidIds.push(e && typeof e.id === "string" ? e.id : "?");
      continue;
    }
    valid.push({
      id: e.id,
      status: e.status,
      startedAt: e.startedAt,
      special: e.specialCategory ?? "none",
      adverse: e.adverseDriving === true,
    });
  }
  if (invalidIds.length > 0) {
    issues.push({
      code: "invalid_event",
      severity: "error",
      message: `${invalidIds.length} event(s) had a missing id, unknown status or invalid time and were ignored.`,
      eventIds: invalidIds.sort(),
    });
  }

  valid.sort(compareEvents);

  const seen = new Map<string, CleanEvent>();
  const deduped: CleanEvent[] = [];
  const dupIds: string[] = [];
  const conflictIds: string[] = [];
  for (const e of valid) {
    const prior = seen.get(e.id);
    if (prior) {
      (sameContent(prior, e) ? dupIds : conflictIds).push(e.id);
      continue;
    }
    seen.set(e.id, e);
    deduped.push(e);
  }
  if (dupIds.length > 0) {
    issues.push({
      code: "duplicate_event_id",
      severity: "info",
      message: `${dupIds.length} exact duplicate event(s) were ignored.`,
      eventIds: dupIds,
    });
  }
  if (conflictIds.length > 0) {
    issues.push({
      code: "conflicting_duplicate_id",
      severity: "warning",
      message: `${conflictIds.length} event id(s) appeared more than once with different content; the earliest version was kept.`,
      eventIds: conflictIds,
    });
  }
  return { events: deduped, issues };
}

export function normalizeEvents(events: readonly DutyEventInput[], now: number): NormalizedLog {
  const { events: cleaned, issues } = cleanEvents(events);

  // Future events.
  const future = cleaned.filter((e) => e.startedAt > now);
  if (future.length > 0) {
    issues.push({
      code: "future_event",
      severity: "warning",
      message: `${future.length} event(s) start after the calculation time and were ignored.`,
      eventIds: future.map((e) => e.id),
    });
  }
  const current = cleaned.filter((e) => e.startedAt <= now);

  // Special categories and adverse flags.
  const inconsistent: string[] = [];
  const adverseIgnored: string[] = [];
  const mapped = current.map((e) => {
    let status = e.status;
    let special = e.special;
    if (special === "personal_conveyance") {
      // PC is off duty. On any other status the flag is ignored (status kept as entered).
      if (status !== "off_duty") {
        inconsistent.push(e.id);
        special = "none";
      }
    } else if (special === "yard_move") {
      // YM is on duty not driving. On rest statuses it becomes on duty (conservative);
      // on driving the event stays driving (more restrictive).
      if (status === "off_duty" || status === "sleeper_berth") {
        inconsistent.push(e.id);
        status = "on_duty_not_driving";
      } else if (status === "driving") {
        inconsistent.push(e.id);
        special = "none";
      }
    }
    let adverse = e.adverse;
    if (adverse && status !== "driving") {
      adverseIgnored.push(e.id);
      adverse = false;
    }
    return { ...e, status, special, adverse };
  });
  if (inconsistent.length > 0) {
    issues.push({
      code: "inconsistent_special_category",
      severity: "warning",
      message: `${inconsistent.length} event(s) had a personal-conveyance or yard-move flag that does not match the status; the more restrictive status was used.`,
      eventIds: inconsistent,
    });
  }
  if (adverseIgnored.length > 0) {
    issues.push({
      code: "adverse_flag_on_non_driving",
      severity: "info",
      message: `${adverseIgnored.length} non-driving event(s) carried an adverse-driving flag, which was ignored.`,
      eventIds: adverseIgnored,
    });
  }

  // Same timestamp: keep the last in (time, id) order.
  const byTime: typeof mapped = [];
  const sameTimeIds: string[] = [];
  for (const e of mapped) {
    const prev = byTime[byTime.length - 1];
    if (prev && prev.startedAt === e.startedAt) {
      sameTimeIds.push(prev.id);
      byTime[byTime.length - 1] = e;
    } else {
      byTime.push(e);
    }
  }
  if (sameTimeIds.length > 0) {
    issues.push({
      code: "duplicate_timestamp",
      severity: "warning",
      message: `${sameTimeIds.length} event(s) shared a timestamp with a later-sorted event and were superseded by it.`,
      eventIds: sameTimeIds,
    });
  }

  // Segments, collapsing consecutive identical statuses.
  const segments: Segment[] = [];
  const collapsedIds: string[] = [];
  for (let i = 0; i < byTime.length; i++) {
    const e = byTime[i];
    const end = i + 1 < byTime.length ? byTime[i + 1].startedAt : now;
    const prev = segments[segments.length - 1];
    if (prev && prev.status === e.status && prev.special === e.special && prev.adverse === e.adverse) {
      prev.end = end;
      prev.eventIds.push(e.id);
      collapsedIds.push(e.id);
      continue;
    }
    segments.push({ start: e.startedAt, end, status: e.status, special: e.special, adverse: e.adverse, eventIds: [e.id] });
  }
  if (collapsedIds.length > 0) {
    issues.push({
      code: "collapsed_duplicate_status",
      severity: "info",
      message: `${collapsedIds.length} event(s) repeated the previous status and were merged into it.`,
      eventIds: collapsedIds,
    });
  }

  return { segments, issues, firstStart: segments.length > 0 ? segments[0].start : null };
}

export const isRest = (status: DutyStatus): boolean => status === "off_duty" || status === "sleeper_berth";
export const isOnDuty = (status: DutyStatus): boolean => status === "driving" || status === "on_duty_not_driving";
