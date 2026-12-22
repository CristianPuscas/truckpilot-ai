/**
 * Load status workflow (ARCHITECTURE_PLAN §2.2 `loads`). THE single source of
 * truth for allowed transitions: the database trigger
 * `app.enforce_load_status_transition` / `app.load_status_transition_allowed`
 * mirrors this table, and the generated fixture in
 * `supabase/tests/13_phase4_loads.test.sql` keeps both in sync (checked by
 * `status.test.ts`; regenerate with `npm run db:gen-load-status`).
 * Pure: no I/O.
 */

export const LOAD_STATUSES = [
  "available",
  "assigned",
  "dispatched",
  "picked_up",
  "in_transit",
  "delivered",
  "cancelled",
] as const;
export type LoadStatus = (typeof LOAD_STATUSES)[number];

export const LOAD_STATUS_LABELS: Record<LoadStatus, string> = {
  available: "Available",
  assigned: "Assigned",
  dispatched: "Dispatched",
  picked_up: "Picked up",
  in_transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/** The happy path shown by the status stepper. */
export const LOAD_STATUS_PATH = [
  "available",
  "assigned",
  "dispatched",
  "picked_up",
  "in_transit",
  "delivered",
] as const satisfies readonly LoadStatus[];

/** Allowed transitions (from → to). Anything not listed is rejected. */
export const LOAD_STATUS_TRANSITIONS: Readonly<Record<LoadStatus, readonly LoadStatus[]>> = Object.freeze({
  available: ["assigned", "cancelled"],
  assigned: ["dispatched", "available", "cancelled"],
  dispatched: ["picked_up", "assigned", "cancelled"],
  picked_up: ["in_transit", "delivered"],
  in_transit: ["delivered"],
  delivered: [],
  cancelled: ["available"],
});

/** Statuses that require an active load_assignments row (the trigger checks this too). */
export const STATUSES_REQUIRING_ASSIGNMENT: readonly LoadStatus[] = [
  "assigned",
  "dispatched",
  "picked_up",
  "in_transit",
  "delivered",
];

/** "Active" loads as counted by the dashboard (§4). */
export const ACTIVE_LOAD_STATUSES: readonly LoadStatus[] = ["assigned", "dispatched", "picked_up", "in_transit"];

/** Transitions only an admin may make (§6.6 `loads.reopen`). */
export const ADMIN_ONLY_TRANSITIONS: ReadonlyArray<readonly [LoadStatus, LoadStatus]> = [["cancelled", "available"]];

/** Statuses from which a load may be cancelled. */
export const CANCELLABLE_STATUSES: readonly LoadStatus[] = LOAD_STATUSES.filter((s) =>
  LOAD_STATUS_TRANSITIONS[s].includes("cancelled"),
);

/** A driver can be (re)assigned while the load is still open. */
export const ASSIGNABLE_STATUSES: readonly LoadStatus[] = [
  "available",
  "assigned",
  "dispatched",
  "picked_up",
  "in_transit",
];

/** Unassigning returns the load to Available (dispatched loads step back through Assigned). */
export const UNASSIGNABLE_STATUSES: readonly LoadStatus[] = ["assigned", "dispatched"];

export function isLoadStatus(value: unknown): value is LoadStatus {
  return typeof value === "string" && (LOAD_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: LoadStatus, to: LoadStatus): boolean {
  return LOAD_STATUS_TRANSITIONS[from].includes(to);
}

export function requiresAssignment(status: LoadStatus): boolean {
  return STATUSES_REQUIRING_ASSIGNMENT.includes(status);
}

export function isAdminOnlyTransition(from: LoadStatus, to: LoadStatus): boolean {
  return ADMIN_ONLY_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

export function isTerminal(status: LoadStatus): boolean {
  return LOAD_STATUS_TRANSITIONS[status].length === 0;
}

export type TransitionCheck =
  | { ok: true }
  | { ok: false; reason: "same_status" | "not_allowed" | "needs_assignment" | "admin_only"; message: string };

/**
 * Validates a requested status change with user-facing messages. The DB
 * trigger enforces the same rules; this lets actions answer before a round trip.
 */
export function checkTransition(
  from: LoadStatus,
  to: LoadStatus,
  ctx: { hasAssignment: boolean; isAdmin: boolean },
): TransitionCheck {
  if (from === to) {
    return { ok: false, reason: "same_status", message: `The load is already ${LOAD_STATUS_LABELS[to].toLowerCase()}.` };
  }
  if (requiresAssignment(to) && !ctx.hasAssignment) {
    return {
      ok: false,
      reason: "needs_assignment",
      message: `Assign a driver before marking the load ${LOAD_STATUS_LABELS[to].toLowerCase()}.`,
    };
  }
  if (!canTransition(from, to)) {
    const allowed = LOAD_STATUS_TRANSITIONS[from];
    return {
      ok: false,
      reason: "not_allowed",
      message: allowed.length
        ? `Can't move a load from ${LOAD_STATUS_LABELS[from].toLowerCase()} to ${LOAD_STATUS_LABELS[to].toLowerCase()}. Next allowed: ${allowed
            .map((s) => LOAD_STATUS_LABELS[s].toLowerCase())
            .join(", ")}.`
        : `${LOAD_STATUS_LABELS[from]} is a final status; the load can't change any more.`,
    };
  }
  if (isAdminOnlyTransition(from, to) && !ctx.isAdmin) {
    return { ok: false, reason: "admin_only", message: "Only an admin can reopen a cancelled load." };
  }
  return { ok: true };
}

/** The forward step from `status` along the happy path (null when there is none). */
export function nextForwardStatus(status: LoadStatus): LoadStatus | null {
  const i = (LOAD_STATUS_PATH as readonly LoadStatus[]).indexOf(status);
  if (i < 0 || i === LOAD_STATUS_PATH.length - 1) return null;
  const next = LOAD_STATUS_PATH[i + 1]!;
  return canTransition(status, next) ? next : null;
}

/**
 * Every (from, to, allowed) pair, in a fixed order. Used to generate the pgTAP
 * fixture that compares the domain table with `app.load_status_transition_allowed`.
 */
export function transitionMatrix(): Array<{ from: LoadStatus; to: LoadStatus; allowed: boolean }> {
  const rows: Array<{ from: LoadStatus; to: LoadStatus; allowed: boolean }> = [];
  for (const from of LOAD_STATUSES) {
    for (const to of LOAD_STATUSES) {
      if (from === to) continue;
      rows.push({ from, to, allowed: canTransition(from, to) });
    }
  }
  return rows;
}

export const STATUS_FIXTURE_BEGIN = "-- BEGIN GENERATED: load status fixture (src/domain/loads/status.ts)";
export const STATUS_FIXTURE_END = "-- END GENERATED: load status fixture";

/**
 * SQL block embedded in the pgTAP test: the transition matrix and the
 * assignment-required set as temp tables. Deterministic text so a test can
 * compare it byte for byte with the committed file.
 */
export function renderStatusFixtureSql(): string {
  const transitions = transitionMatrix()
    .map((r) => `  ('${r.from}', '${r.to}', ${r.allowed})`)
    .join(",\n");
  const needs = LOAD_STATUSES.map((s) => `  ('${s}', ${requiresAssignment(s)})`).join(",\n");
  return [
    STATUS_FIXTURE_BEGIN,
    "-- Do not edit by hand: run `npm run db:gen-load-status` after changing status.ts.",
    "create temp table fx_load_transitions (from_status public.load_status, to_status public.load_status, allowed boolean) on commit drop;",
    "insert into fx_load_transitions values",
    `${transitions};`,
    "create temp table fx_load_needs_assignment (status public.load_status, needs boolean) on commit drop;",
    "insert into fx_load_needs_assignment values",
    `${needs};`,
    STATUS_FIXTURE_END,
  ].join("\n");
}
