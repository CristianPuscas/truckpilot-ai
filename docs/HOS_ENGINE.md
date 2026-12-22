# HOS engine (`src/domain/hos`)

Deterministic Hours-of-Service calculator for US **property-carrying** CMV drivers,
based on 49 CFR Part 395 (2020 final rule). Ruleset version: `us-property-2020.1`
(`HOS_RULESET_VERSION`; `+custom` is appended when `limitsOverride` is used).

> **Calculations are an operational aid and have not been independently validated for
> regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B).**
> Nothing in this engine is a legal compliance determination. The UI must show this
> text (`HOS_DISCLAIMER`) wherever HOS numbers appear.

Design source: `docs/ARCHITECTURE_PLAN.md` §5 and §7 (Phase 3).

## 1. Purity rules

- Pure TypeScript. No I/O, no `Date.now()`, no environment, no Next/React/Supabase
  imports (enforced by ESLint `DOMAIN_PURITY`).
- `now` and the home-terminal IANA timezone are inputs. Instants are epoch ms in,
  ISO-8601 UTC strings out. Day boundaries use `@date-fns/tz`.
- Total: never throws on data. Bad data becomes `dataQuality` issues. It throws only
  when `now` is not a finite number (a caller bug).
- Byte-identical output for identical input, whatever the event order.
- Timezone lookups (`Intl` through `@date-fns/tz`) are memoized in bounded module-level
  caches in `time.ts` (per timezone and UTC hour; an hour containing a transition is
  never cached). They memoize deterministic functions only, so they change speed, not
  results (~2.7 → ~0.5 ms per 17-day driver log in a local benchmark).

## 2. Public API (`src/domain/hos/index.ts`)

```ts
computeHos(input: HosInput): HosResult
explainHos(result: Omit<HosResult, "explain">): HosExplanation   // also embedded as result.explain

hashHosInput(input: Pick<HosInput, "events" | "timezone" | "config">): string   // "hos1-<28 hex>", excludes `now`
canonicalHosInput(...same): string                                              // canonical JSON (service may SHA-256 it)

dutyEventFromRow(row: DutyEventRow): DutyEventInput | null      // v_duty_events_effective row → input
dutyEventsFromRows(rows: readonly DutyEventRow[]): DutyEventInput[]
hosConfigFromSettings(row: HosSettingsRow | null): HosRulesetConfig   // company_settings row → config

ASSUMPTIONS, HOS_DISCLAIMER, HOS_RULESET_VERSION, DEFAULT_HOS_CONFIG, US_PROPERTY_LIMITS,
CYCLE_RULES, CFR, VIOLATION_CFR, VIOLATION_RULE_DB, VIOLATION_LOOKBACK_MIN,
SEVERITY_BANDS, severityFor, NOT_APPLIED
// plus every type in types.ts
```

### Input

```ts
interface DutyEventInput { id: string; status: DutyStatus; startedAt: number /* epoch ms */;
                           specialCategory?: "none" | "personal_conveyance" | "yard_move"; adverseDriving?: boolean }
interface HosInput { events: readonly DutyEventInput[]; now: number; timezone: string; config: HosRulesetConfig }
interface HosRulesetConfig {
  cycle: "us_60_7" | "us_70_8";            // company_settings.hos_cycle_rule (default us_70_8)
  dayStartLocalTime: string;               // 'HH:mm' or 'HH:mm:ss' (hos_day_start_time, default 00:00)
  splitSleeperEnabled: boolean;            // hos_split_sleeper_enabled (default true)
  restart34Enabled: boolean;               // hos_restart_34_enabled (default true)
  adverseDrivingEnabled: boolean;          // hos_adverse_driving_enabled (default false) — requires verification
  shortHaulEnabled: boolean;               // reserved, NOT implemented → notApplied
  bigDay16hEnabled: boolean;               // reserved, NOT implemented → notApplied
  warnThresholdsMin: { drive; shift; break; cycle };   // hos_warn_*_min (60/60/30/120)
  limitsOverride?: Partial<HosLimits>;     // tests / future rulesets only; never expose in the UI
}
```

`DutyStatus` and the special categories are the DB enums `duty_status` and
`special_driving_category`. Feed the engine **effective** events only
(`v_duty_events_effective`) covering at least 8 days before `now` plus the last event
before that window. The services load more — the reporting window plus the cycle
window (`src/server/services/hos-window.ts`, 17 days for 70/8): see §7.

### Output (`HosResult`, abridged; see `types.ts` for every field)

| Field | Meaning |
|---|---|
| `currentStatus`, `currentStatusSince`, `currentSpecialCategory` | Status at `now` (null when there is no data). |
| `canDrive`, `limitingFactor`, `blockers`, `alertLevel` | `alertLevel` matches the `hos_alert_level` enum. `blockers` = clocks at 0. |
| `clocks` | `driveRemainingMin` (11 h, +2 h adverse), `shiftRemainingMin` (14 h window, +2 h adverse), `breakRemainingMin` (driving minutes until a 30-min break is required), `cycleRemainingMin`, `availableDrivingNowMin` = min(drive, shift, cycle), `availableBeforeBreakMin` = min(that, break). |
| `timestamps` / `untilMin` | `shiftStartedAt`, `shiftEndsAt` (time until shift expiry), `breakRequiredAt` (if driving from now), `cycleExhaustedAt` (if on duty continuously from now, **including** hours regained at day starts), `tenHourResetAt`, `restart34At` (current rest start, or now, + 10 h / 34 h), `earliestDriveAt` (null when the driver can drive). `untilMin` gives minutes from `now` (0 when past). |
| `nextReset` | Next reset milestone reachable by resting: `{kind:'10h_reset'|'34h_restart', at}`. |
| `shift` | `anchorAt` (recalculation point), `startedAt`, `drivenMin`, `elapsedMin`, `excludedMin` (split time), `adverseDrivingApplied`, effective limits, `splitSleeper` (`state` none / first_qualified / paired, periods, `lastPair`, `pendingRequirement`). |
| `cycle` | `usedMin`, `remainingMin`, `windowStart`, `lastRestartEndedAt`, **`recap`** (one ACTUAL row per carrier day of the window: drive / ON / OFF / SB / PC / YM minutes, `onDutyTotalMin`, `countedOnDutyMin`, `dayLengthMin` 1380/1440/1500, `coverage`, `isToday`, `isBeforeRestart`, `kind:'actual'`) and **`projection`** (one PROJECTED row per upcoming day start, `windowDays` rows: `hoursRegainedAtDayStartMin`, `availableAtDayStartMin`, `availableWithRestartMin`, `restartCompleteByDayStart`, `kind:'projected'`, `assumes:'no_further_on_duty'`). |
| `restart34` | Rest-in-progress tracker: `resting`, `restStartedAt`, `restElapsedMin`, `tenHourRemainingMin`, `restart34RemainingMin`, completion times, `lastCompletedAt`. |
| `violations` | `{rule, dbRule, cfr, severity, startedAt, endedAt, overByMin, eventIds, ongoing, provisional}` for driving that ended in the last 8 days. `dbRule` is the `violation_rule` enum value, `severity` the `violation_severity` enum value. |
| `warnings` | Threshold warnings (`DRIVE_LOW`, `SHIFT_LOW`, `BREAK_LOW`, `CYCLE_LOW`, inclusive of the threshold) and review/info/data items (`ADVERSE_DRIVING_APPLIED`, `ADVERSE_FLAG_IGNORED`, `SPLIT_SLEEPER_PENDING`, `PERSONAL_CONVEYANCE_USED`, `YARD_MOVE_USED`, `CYCLE_UNVERIFIED`). |
| `dataQuality` | `insufficient_history`, `unknown_initial_status`, `future_event`, `invalid_event`, `duplicate_event_id`, `conflicting_duplicate_id`, `duplicate_timestamp`, `collapsed_duplicate_status`, `inconsistent_special_category`, `adverse_flag_on_non_driving`, `invalid_timezone`, `invalid_day_start`. |
| `assumptions` | The full `ASSUMPTIONS` list (code, category, requiresVerification, text). |
| `notApplied` | `short_haul_150_air_mile`, `big_day_16h` when those toggles are on. |
| `explain` | `{headline, reasons[]}` — structured reasons (`code`, `severity`, `text`, optional `clock`, `at`, `minutes`, `cfr`). The UI and the AI assistant render these; **the AI must never compute hours itself.** |
| `inputHash`, `asOf`, `rulesetVersion`, `timezone` | Snapshot identity (`hos_calculations.input_hash`, `as_of`, `ruleset_version`). |

Rounding: computed in ms; remaining values are floored and used values ceiled (conservative).

## 3. Rules implemented

| # | Rule | CFR | Implementation |
|---|---|---|---|
| R1 | 10 consecutive hours off duty (OFF + SB combined) resets the shift | 395.3(a)(1) | Maximal OFF/SB blocks ≥ 600 min. 9:59 is not a reset; 10:00 is. |
| R2 | 14-hour window; off-duty time does not extend it | 395.3(a)(2) | `elapsed = t − anchor − excluded split periods`; only *driving* after the window is a violation. |
| R3 | 11 hours driving | 395.3(a)(3)(i) | Driving since the anchor; 11:00 legal, 11:01 is a 1-min violation. |
| R4 | 30-minute break after 8 cumulative driving hours (2020 rule) | 395.3(a)(3)(ii) | Any ≥ 30 consecutive minutes of non-driving (OFF, SB, ON or a mix) resets the counter; 29 min does not; 15 + 15 separated by driving does not. |
| R5 | 60 h / 7 days or 70 h / 8 days | 395.3(b) | Rolling carrier days in the home-terminal timezone (DST-aware); on duty = driving + on duty not driving. |
| R6 | 34-hour restart | 395.3(c) | OFF/SB block ≥ 2040 min sets cycle hours to zero (toggle). 33:59 does not. 2013 suspended provisions not applied. |
| R7 | Split sleeper 7/3, 8/2 and any ≥7 SB + ≥2 with ≥10 total, either order | 395.1(g)(1)(ii) | Adjacent qualifying periods since the last reset are paired; pairs chain; the anchor moves to the end of the first period; both periods are excluded from the 14 h; pending periods are not excluded (conservative). |
| R8 | Adverse driving conditions (+2 h on 11 and 14) | 395.1(b)(1) | Toggle; applies to a shift containing a driving event flagged `adverseDriving`. Requires verification and Safety review. |
| R9 | Personal conveyance = off duty; yard move = on duty not driving | FMCSA guidance | Mapped in normalisation; mismatched flags resolve to the more restrictive status and are flagged. |

### Algorithm (deterministic)

1. **Normalise** (`normalize.ts`): validate, sort by (time, id, …), de-duplicate ids, drop
   future events, resolve same-timestamp events (last in order wins), map PC/YM, build
   contiguous segments ending at `now`, collapse identical consecutive statuses.
2. **Rest periods** (`rest-periods.ts`): rest blocks (with the longest consecutive SB run),
   non-driving runs, resets, restarts, shifts, split candidates (≥ 2 h) and adjacent pairs.
3. **Shift state at an instant** (`shift.ts`): anchor = end of the first period of the latest
   pair completed by that instant (else the shift start); excluded = the second period of
   that pair plus any later period that pairs with its successor (as known at `now`).
4. **Cycle** (`cycle.ts`, `projection.ts`): used at an instant, recap rows, exact
   `cycleExhaustedAt`, projection rows.
5. **Violations replay** (`violations.ts`): for every driving segment the anchor, exclusions
   and limits are constant, so each limit is solved exactly; the cycle check is split at
   day boundaries. Intervals merge into one violation per rule per shift (per break period
   for BREAK_30).
6. **Alert level**: `violation` if a violation ended inside the cycle window or the current
   shift; else `out_of_hours` if the driver cannot drive; else `warning` if a clock is at or
   below its threshold; else `ok`.
7. **earliestDriveAt**: latest of the active blockers — drive/shift → 10 h reset; break →
   start of the current non-driving run (or now) + 30 min; cycle → min(first projected day
   start with hours available, 34 h restart).

## 4. Assumptions (`ASSUMPTIONS`, also returned in every result)

| Code | Category | Verify | Summary |
|---|---|---|---|
| NOT_AN_ELD | disclaimer | yes | Not an ELD; not a legal compliance determination until independently validated. |
| PROPERTY_CARRYING_ONLY | scope | no | 395.3 only; passenger-carrying 395.5 not covered. |
| DAY_START | configuration | yes | Carrier 24-hour period from the configured local time; a day start in a DST gap moves to the next valid time. |
| CYCLE_RULE | configuration | yes | Carrier operates every day: 70/8 default, 60/7 selectable. |
| OFF_SB_COMBINE | assumption | yes | OFF and SB combine toward 10 h and 34 h. |
| BREAK_2020 | assumption | no | 30-minute break per the 2020 rule. |
| WINDOW_NOT_EXTENDED | assumption | no | Breaks do not extend the 14 h; only driving past a limit is a violation. |
| SPLIT_SLEEPER_PAIRING | assumption | yes | Pairing rules (adjacent, chaining, SB part of the long period, reset never a split period). |
| SPLIT_PENDING_CONSERVATIVE | assumption | yes | Pending periods not excluded in current clocks; violations a pending period could cure are `provisional`. |
| RESTART_34 | assumption | no | 34 consecutive hours OFF/SB; 2013 provisions not applied. |
| ADVERSE_DRIVING | configuration | yes | Manual flag; Safety reviews every use. |
| SHORT_HAUL_NOT_IMPLEMENTED | not_implemented | yes | 395.1(e)(1) and 395.1(o) reserved toggles → `notApplied`. |
| OTHER_EXCEPTIONS_OUT_OF_SCOPE | out_of_scope | no | Agricultural, oilfield/construction 24 h restart, Alaska/Hawaii, emergency relief, intrastate. |
| PC_YM_TRUSTED | assumption | yes | PC/YM trusted as entered; legitimacy is a Safety review item. |
| TEAM_PASSENGER_SEAT | not_implemented | yes | Each team driver calculated alone; passenger-seat 2 h provision not implemented. |
| UNKNOWN_INITIAL_STATUS | assumption | no | Before the first event: off duty for 11/14/break, not a restart, zero unknown on-duty hours; flagged. |
| INPUT_NORMALIZATION | assumption | no | Sorting, de-duplication, future events, same-timestamp resolution. |
| ROUNDING | assumption | no | Remaining floored, used ceiled. |
| CYCLE_PROJECTION | assumption | no | Projections assume no further on duty; `cycleExhaustedAt` assumes continuous on duty and includes roll-off. |
| VIOLATION_SCOPE | assumption | no | Violations over the supplied events, reported for 8 days; early-history cycle checks may undercount. |
| SEVERITY_TRIAGE | assumption | no | Severity bands by minutes over (≤15 low, ≤60 medium, ≤180 high, else critical) — triage only. |
| CFR_CITATIONS | disclaimer | yes | Paragraph-level citations must be verified before release. |

## 5. Needs independent validation before any compliance claim

- Split-sleeper pairing against the FMCSA split-sleeper guidance examples, especially:
  pairing only *adjacent* qualifying periods, using only the consecutive SB part of a mixed
  rest block as the long period, the hindsight evaluation of driving between the two
  periods, and the conservative pending state.
- Adverse-driving application (shift scope, manual flag) and personal-conveyance / yard-move use.
- Carrier day start and 60/7 vs 70/8 choice per carrier.
- Violation boundaries (`>` limit, e.g. 11:00 legal and 11:01 a violation) and the cycle check
  "driving after having been on duty 70 hours".
- Every CFR paragraph citation in `CFR` / UI strings.
- Behaviour around missing history (`insufficient_history`): cycle numbers are unverified.

## 6. Tests (`src/domain/hos/__tests__/`, Vitest + fast-check)

| File | Covers |
|---|---|
| `catalogue.test.ts` | §5.5 items 1–11, 19–25, 31–43: fresh restart; 11 h straight; 11:00 vs 11:01; window exactly used vs 14:01; off-duty break doesn't extend the window; 30-min break with ON, 29 vs 30 min, 15+15; 9:59 vs 10:00 reset; OFF+SB reset; 70/8 eight days × 8.75 h (recap, projection, earliest drive); CYCLE_70_8 and CYCLE_60_7 violations; 60/7 vs 70/8; 33:59 vs 34:00 restart; restart disabled; on duty past 14 h; PC/YM; adverse on/off and per-shift scope; short-haul/big-day notApplied; unsorted, duplicate, future and empty input; insufficient history; ongoing 10 h rest; earliestDriveAt per blocker; thresholds at exactly the threshold; hash and byte-identical results. |
| `split-sleeper.test.ts` | §5.5 items 12–18: 7/3, 8/2 (2 h first, 11:00 exactly legal and 11:01 not), 7.5/2.5, invalid 7/2, OFF 7 + 3, 6/4, non-consecutive SB, mixed OFF+SB long period, chained pairs, pending pair, provisional violation cancelled when the pair completes, paused window during the second period, team patterns (D 8 / SB 10 and chained 7/3). |
| `cycle-calendar.test.ts` | §5.5 items 26–30: DST spring-forward (23 h) and fall-back (25 h) days in America/Chicago, 06:00 day start, day start in the DST gap, New York vs Los Angeles, midnight-crossing segments; recap before/after restart; restart tracker; projection with restart; `cycleExhaustedAt` with roll-off. |
| `input-handling.test.ts` | Invalid events, duplicate/conflicting ids, same timestamps, special-category sanitising, gap before the first event, invalid timezone/day start/cycle, limits override, adapters, hash. |
| `explain.test.ts` | Headlines, reasons, CFR references, local-time text, purity. |
| `time-cache.test.ts` | The timezone memo caches in `time.ts` (offset + abbreviation per timezone and UTC hour, day starts, timezone validity) give exactly the uncached `@date-fns/tz` results: every 7 minutes around DST transitions (Chicago, New York, Los Angeles, London, St. John's), Lord Howe's mid-hour 30-minute shift (that hour is never cached), Kathmandu, UTC, a historical LMT offset with seconds, a carrier day start inside the DST gap; 23 h / 25 h days; bounded sizes; byte-identical `computeHos` with cold and warm caches. |
| `properties.test.ts` | fast-check: agreement with a brute-force minute-grid **oracle** (`oracle.ts`, test-only) on all four clocks and every violating minute for random logs (split and adverse off, 60/7 and 70/8, restart on/off, four timezones, DST dates); clocks within [0, limit]; `availableDrivingNowMin ≤` every clock; drive/shift/break monotonic while driving continues; order-independence; recap rows add up to the day length. |

Item 46 of §5.5 (corrections → effective view → engine) is a service integration test
(`src/server/services/__tests__`), not part of this module.

Note on §5.5 item 3: the plan's example "ON 3h, D 8h, OFF 0.5h, D 3h" totals 14.5 h and is
**not** legal (the last 30 min of driving are past the 14-hour window). The tests check the
corrected legal variant (ON 2.5h) and the 14.5 h variant as a 30-minute WINDOW_14 violation.

Run: `npx vitest run src/domain/hos --coverage --coverage.include='src/domain/hos/**'`.

## 7. Notes for the service and UI layers

- Load **effective** events only. Convert ISO to epoch ms with `dutyEventsFromRows`, settings
  with `hosConfigFromSettings` (it trims Postgres `HH:mm:ss`).
- Pass the driver's home-terminal timezone; an invalid one falls back to UTC with an error issue.
- `inputHash` excludes `now`; use it together with `asOf` (`hos_calculations` unique key).
- Engine violations map to `violations` rows via `dbRule`, `severity`, `startedAt`
  (`occurred_at`), `endedAt`, `overByMin`, `eventIds` (`related_event_ids`), `rulesetVersion`.
  The unique key is (driver, rule, occurred_at): a violation's start can move or a violation
  can disappear between runs (an ongoing violation grows; a **provisional** WINDOW_14 vanishes
  when a split pair completes). Treat `provisional` violations as not yet confirmed and
  reconcile open engine violations on every run.
- `clocks.*` are already conservative whole minutes; DB check constraints (`>= 0`) hold.
- Show recap rows (`kind:'actual'`) and projection rows (`kind:'projected'`) with distinct
  styling, plus the timezone and `HOS_DISCLAIMER`. Show `assumptions` in the drawer and
  `dataQuality`/`CYCLE_UNVERIFIED` prominently.
- The AI assistant should be given `explain`, `clocks`, `timestamps`, `violations`,
  `assumptions` and `notApplied` and must not do arithmetic on hours.
- "What-if": clone the event list, add hypothetical events, and run `computeHos` again;
  label the output as a projection.

### Service notes (src/server/services/hos-window.ts, hos-core.ts)

These rules live in the service layer; the engine is unchanged by them.

**Input window (one helper for every read and write path).** Violations are reported for
driving that ended in the last 8 days, and the cycle check for driving at instant *t* sums
on-duty time over the 7/8 carrier days ending with *t*'s day. So the board, the driver
page, the cycle calculator / what-if, the correction dry run and the snapshot service all
load `hosInputWindowDays(config)` = 8 reporting days + cycle days + 1 = **17 days (70/8),
16 days (60/7)** of effective events, plus the last event before that window.

**History coverage.** When older events were cut off (an event exists before the window),
hours before the earliest loaded event are unknown and the engine counts them as zero.
A cycle violation whose cycle window (bounded conservatively as `start − cycle days − 1 h`,
DST slack) reaches before that point would be undercounted and would drift as `now`
advances, so it is **not reported**: it is removed from `violations` and an
`insufficient_history` data-quality issue (warning) names it. A 34-hour restart found in
the loaded data before the violation makes the window covered. With 17 days loaded every
violation that starts inside the 8-day reporting window is covered, so its start,
over-by and row identity (`driver, rule, occurred_at`) are stable across recomputes.
Known limit: a single "shift" with no 10-hour rest for more than 8 days that started
before the window can still produce a merged violation whose start moves; such a log is
not plausible and is flagged by the checks below.

**Open trailing segment.** The newest event is assumed to continue until `now`. A trailing
driving or on-duty segment longer than the 14-hour window (`TRAILING_SEGMENT_PLAUSIBLE_MIN`)
adds `log_possibly_incomplete` (warning): the log is probably being back-filled or is
missing its next status. Violations are still shown in the snapshot and the UI.

**Recording rule (what is persisted to `violations` and notified).** The engine result is
always shown live; a computed violation is *recorded* (inserted, reopened, notified) only
when all of these hold, otherwise it is *held* (`ComputeOutcome.violations.held`):

1. it is not `provisional` (a pending split-sleeper period could cancel it);
2. the driver's log has **settled**: no manual or ELD-imported `duty_status_events` row
   was created for the driver in the last `HOS_LOG_SETTLE_MIN` = 15 minutes (the table is
   append-only, so `created_at` is when someone last wrote the log). Approved corrections
   and voids (origin `correction`) are reviewed, deliberate changes and apply at once;
   approving a series of insert corrections one by one is therefore not covered by the
   settle period;
3. if it is `ongoing` (it rests on the open trailing driving segment), that segment is
   plausible (≤ 14 h, i.e. no `log_possibly_incomplete`).

Threshold warnings (`hos_warning` notifications) follow rules 2 and 3 too. Held violations
are re-evaluated by `ensureFreshSnapshots`: on every dashboard load (snapshots > 15 minutes
old, at most `DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT` = **20 drivers per load**, oldest first,
so a large fleet that went stale at once is caught up over several loads) and by the
`hos_refresh` cron job (`/api/cron/hourly`: drivers whose latest snapshot still has engine
violations, then snapshots > 20 minutes old, ≤ 300 drivers; `/api/cron/daily`: > 60 minutes,
≤ 500 drivers; see docs/RUNBOOK.md §2.3). A genuine violation — a driver who is actually
driving past a limit with a current log — is therefore recorded and notified at the latest
one snapshot cycle after the log settles (with neither dashboard traffic nor the hourly cron,
at the daily run); a log entered event by event, in any order, is judged only once it is
complete. Rows are never closed
while the log is settling either. The seed backdates `created_at` to `started_at` so the
demo log reads as recorded live.

**Superseded violations.** An open / under-review engine row inside the reporting window
that the engine no longer finds (after a correction or a completed entry; the log has
settled; for cycle rows the window is covered) is **closed**: `status = 'resolved'`,
`resolution_note` "Auto-resolved: …", `details.resolution = 'superseded_by_recalc'`,
`details.superseded_by_recalc = true` (row-level audit trigger records the change; admins
and safety get an info notification). If the engine finds the same violation again, the
row is reopened. Check constraint `violations_superseded_not_open` makes sure such a row
never counts as open (`get_dashboard_stats.open_violations`). Rows Safety reviewed
(confirmed / dismissed / manually resolved) are never touched.

**Update throttling.** An open row is rewritten (and audited) only on a material change:
severity, the `ongoing` / `provisional` flags, a missing end, or — while ongoing — growth of
at least `ONGOING_UPDATE_STEP_MIN` = 15 minutes. When the driving has ended, one write
brings the row to its final values.

**Board result reuse (`src/server/queries/hos.ts`, read-only).** The `/hos` board loads
every driver's engine input in one `hos_board_events` RPC per 500 drivers (security
invoker: same RLS and rows as the per-driver reads) and may reuse a driver's board result
from an earlier board request for **15–30 s** (a fixed per-driver limit between
`HOS_BOARD_REUSE_MS / 2` and `HOS_BOARD_REUSE_MS` = 30 s, so a cold board's results do not
all expire together). Reuse is keyed by the identical engine input — timezone, HOS settings,
history coverage and every effective row's id / status / start / special category / adverse
flag, in order — and is refused when any row starts after the reused calculation time. Any
new, corrected or voided event, settings change or window shift recomputes that driver at
once. A reused row is exactly `computeHos` at its own `asOf`; the board shows the oldest
`asOf`. The cache is per server process and bounded (5 000 drivers); the driver page, the
cycle calculator, snapshots and violation recording always run the engine live.

**Display.** Violation and warning notification bodies show durations as h:mm
(`formatHm`); explain text uses rule names (`VIOLATION_LABEL`, e.g. "70-hour/8-day cycle"),
never raw codes. The primary "drivable now" figure everywhere (driver page card, board,
Explain headline) is `clocks.availableBeforeBreakMin`; `availableDrivingNowMin` is shown as
the secondary "in total with a 30-minute break" when the break is what limits it.

