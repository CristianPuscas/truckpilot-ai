# HOS engine assumptions

<!-- GENERATED FILE — do not edit by hand. Source: src/domain/hos (ASSUMPTIONS, NOT_APPLIED, CFR).
     Regenerate: npx tsx scripts/gen-hos-assumptions.ts   (CI check: --check) -->

Ruleset version: `us-property-2020.1` · 22 assumptions, 11 require verification.

> **Not a compliance determination.** Calculations are an operational aid and have not been independently validated for regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B).
> Every number TruckPilot AI shows for Hours of Service is an operational aid for dispatch and
> safety triage. It is not a legal compliance determination, and the items marked
> **Verify** below must be reviewed by the carrier's Safety/Compliance owner (and, where
> needed, counsel) before the results are relied on.

The same list is returned in every `HosResult.assumptions`, shown in the UI "HOS assumptions"
drawer and given verbatim to the AI assistant. See docs/HOS_ENGINE.md for the engine design.

## Assumptions

| # | Code | Category | Verify | CFR references | Assumption |
|---|------|----------|--------|----------------|------------|
| 1 | `NOT_AN_ELD` | disclaimer | **Verify** | 49 CFR 395 Subpart B | Calculations are an operational aid and have not been independently validated for regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B). Results are not a legal compliance determination until independently validated. |
| 2 | `PROPERTY_CARRYING_ONLY` | scope | — | 49 CFR 395.3<br>49 CFR 395.5 | Rules for property-carrying CMV drivers only (49 CFR 395.3). Passenger-carrying rules (395.5) are not covered. |
| 3 | `DAY_START` | configuration | **Verify** | — | Cycle days are carrier 24-hour periods starting at the configured local time (default midnight) in the driver's home-terminal timezone. A day start inside a DST gap moves to the first valid local time after it. Verify per carrier. |
| 4 | `CYCLE_RULE` | configuration | **Verify** | 49 CFR 395.3(b)(1)<br>49 CFR 395.3(b)(2) | The carrier is assumed to operate every day of the week: 70 hours / 8 days by default, 60 hours / 7 days selectable. Verify per carrier. |
| 5 | `OFF_SB_COMBINE` | assumption | **Verify** | 49 CFR 395.3(a)(1)<br>49 CFR 395.3(c) | Off-duty and sleeper-berth time combine (consecutively) toward the 10-hour reset and the 34-hour restart. |
| 6 | `BREAK_2020` | assumption | — | 49 CFR 395.3(a)(3)(ii) | 30-minute break (2020 rule): required after 8 cumulative hours of driving; satisfied by any 30 consecutive minutes of non-driving status (off duty, sleeper berth, on duty not driving, or a combination). Shorter interruptions do not add up. |
| 7 | `WINDOW_NOT_EXTENDED` | assumption | — | 49 CFR 395.3(a)(2) | Off-duty and on-duty breaks do not extend the 14-hour window; only qualifying split-sleeper periods are excluded from it. Only driving after a limit is a violation; on-duty work after the 14th hour is not. |
| 8 | `SPLIT_SLEEPER_PAIRING` | assumption | **Verify** | 49 CFR 395.1(g)(1)(ii) | Split sleeper (2020 rule): a period of at least 7 consecutive hours in the sleeper berth plus a separate period of at least 2 hours off duty, sleeper berth or a combination, totalling at least 10 hours, in either order. Only adjacent qualifying periods (rest periods of 2 h or more since the last 10-hour reset) are paired; pairs chain. The long period counts only its consecutive sleeper-berth part. Neither period counts against the 14 hours and limits are recalculated from the end of the first period. A 10-hour reset is never used as a split period. Verify against the FMCSA split-sleeper guidance examples. |
| 9 | `SPLIT_PENDING_CONSERVATIVE` | assumption | **Verify** | 49 CFR 395.1(g)(1)(ii) | Until a split pair is complete, current clocks use the normal calculation (the pending period is not excluded). This is conservative. Past driving is evaluated with every pair known at the time of calculation; a 14-hour violation that a pending period could still cure is marked provisional. |
| 10 | `RESTART_34` | assumption | — | 49 CFR 395.3(c) | A 34-hour restart is any 34 or more consecutive hours off duty / sleeper berth and sets cycle hours to zero at its end. The suspended 2013 provisions (two 1–5 a.m. periods, once per 168 hours) are not applied. |
| 11 | `ADVERSE_DRIVING` | configuration | **Verify** | 49 CFR 395.1(b)(1) | Adverse driving conditions (395.1(b)(1)): when enabled, the 11- and 14-hour limits are extended by up to 2 hours for a shift that contains a driving event manually flagged as adverse. The engine does not judge whether conditions qualified; Safety must review every use. |
| 12 | `SHORT_HAUL_NOT_IMPLEMENTED` | not_implemented | **Verify** | 49 CFR 395.1(e)(1)<br>49 CFR 395.1(o) | Short-haul 150 air-mile exception (395.1(e)(1)) and the 16-hour big-day exception (395.1(o)) are reserved toggles, not implemented; when enabled they are listed in notApplied and calculations are unchanged. |
| 13 | `OTHER_EXCEPTIONS_OUT_OF_SCOPE` | out_of_scope | — | 49 CFR 395.1(k)<br>49 CFR 395.1(d)<br>49 CFR 395.1(h)<br>49 CFR 390.23 | Out of scope: agricultural (395.1(k)), oilfield and construction/ground-water drilling 24-hour restarts (395.1(d)), Alaska/Hawaii (395.1(h)/(i)), emergency relief (390.23), and state intrastate variations. |
| 14 | `PC_YM_TRUSTED` | assumption | **Verify** | — | Personal conveyance is counted as off duty and yard moves as on duty not driving, as entered. Whether each use was legitimate is a Safety review item. |
| 15 | `TEAM_PASSENGER_SEAT` | not_implemented | **Verify** | — | Team driving: each driver's log is calculated on its own. The provision allowing up to 2 hours in the passenger seat as off duty is not implemented; passenger-seat time is treated as entered. |
| 16 | `UNKNOWN_INITIAL_STATUS` | assumption | — | — | The status before the first known event is unknown. For the 11/14-hour and break clocks it is treated as off duty (the first event starts a fresh shift); it is not treated as a 34-hour restart, and on-duty hours before the first event are unknown (counted as zero). Such results are flagged insufficient_history and cycle numbers are unverified. |
| 17 | `INPUT_NORMALIZATION` | assumption | — | — | Events are sorted by time (then id). Events after the calculation time are ignored and flagged. Events with the same id are kept once; events with the same timestamp keep only the last one in (time, id) order. Consecutive identical statuses are merged. |
| 18 | `ROUNDING` | assumption | — | — | Times are computed in milliseconds. Remaining minutes are rounded down and used minutes are rounded up (conservative). |
| 19 | `CYCLE_PROJECTION` | assumption | — | — | Projected cycle availability assumes no further on-duty time after the calculation time; rows are projections, not actual hours. cycleExhaustedAt assumes continuous on-duty time from now and includes hours regained at day starts. |
| 20 | `VIOLATION_SCOPE` | assumption | — | — | Violations are evaluated over the supplied events and reported for the last 8 days. Cycle checks for driving near the start of the supplied history may be undercounted when earlier events are missing. |
| 21 | `SEVERITY_TRIAGE` | assumption | — | — | Violation severity is an operational triage band by driving minutes past the limit (≤15 low, ≤60 medium, ≤180 high, otherwise critical), not a regulatory classification. |
| 22 | `CFR_CITATIONS` | disclaimer | **Verify** | — | Paragraph-level CFR citations shown in the UI must be verified before release. |

## Items requiring verification (checklist)

- [ ] `NOT_AN_ELD` — Calculations are an operational aid and have not been independently validated for regulatory compliance.
- [ ] `DAY_START` — Cycle days are carrier 24-hour periods starting at the configured local time (default midnight) in the driver's home-terminal timezone.
- [ ] `CYCLE_RULE` — The carrier is assumed to operate every day of the week: 70 hours / 8 days by default, 60 hours / 7 days selectable.
- [ ] `OFF_SB_COMBINE` — Off-duty and sleeper-berth time combine (consecutively) toward the 10-hour reset and the 34-hour restart.
- [ ] `SPLIT_SLEEPER_PAIRING` — Split sleeper (2020 rule): a period of at least 7 consecutive hours in the sleeper berth plus a separate period of at least 2 hours off duty, sleeper berth or a combination, totalling at least 10 hours, in either order.
- [ ] `SPLIT_PENDING_CONSERVATIVE` — Until a split pair is complete, current clocks use the normal calculation (the pending period is not excluded).
- [ ] `ADVERSE_DRIVING` — Adverse driving conditions (395.1(b)(1)): when enabled, the 11- and 14-hour limits are extended by up to 2 hours for a shift that contains a driving event manually flagged as adverse.
- [ ] `SHORT_HAUL_NOT_IMPLEMENTED` — Short-haul 150 air-mile exception (395.1(e)(1)) and the 16-hour big-day exception (395.1(o)) are reserved toggles, not implemented; when enabled they are listed in notApplied and calculations are unchanged.
- [ ] `PC_YM_TRUSTED` — Personal conveyance is counted as off duty and yard moves as on duty not driving, as entered.
- [ ] `TEAM_PASSENGER_SEAT` — Team driving: each driver's log is calculated on its own.
- [ ] `CFR_CITATIONS` — Paragraph-level CFR citations shown in the UI must be verified before release.

## Not applied (reserved toggles)

When one of these company settings is switched on, the engine lists the identifier in
`HosResult.notApplied` and calculates exactly as if it were off.

| Identifier | Exception | CFR reference | Setting column |
|------------|-----------|---------------|---------|
| `short_haul_150_air_mile` | Short-haul 150 air-mile exception | 49 CFR 395.1(e)(1) | `company_settings.hos_short_haul_enabled` |
| `big_day_16h` | 16-hour big-day exception | 49 CFR 395.1(o) | `company_settings.hos_big_day_16h_enabled` |

## CFR references used by the engine

Paragraph-level citations must be verified before release (assumption `CFR_CITATIONS`).

| Key | Citation |
|-----|----------|
| `RESET_10` | 49 CFR 395.3(a)(1) |
| `WINDOW_14` | 49 CFR 395.3(a)(2) |
| `DRIVE_11` | 49 CFR 395.3(a)(3)(i) |
| `BREAK_30` | 49 CFR 395.3(a)(3)(ii) |
| `CYCLE_60_7` | 49 CFR 395.3(b)(1) |
| `CYCLE_70_8` | 49 CFR 395.3(b)(2) |
| `RESTART_34` | 49 CFR 395.3(c) |
| `SPLIT_SLEEPER` | 49 CFR 395.1(g)(1)(ii) |
| `ADVERSE` | 49 CFR 395.1(b)(1) |
| `SHORT_HAUL` | 49 CFR 395.1(e)(1) |
| `BIG_DAY` | 49 CFR 395.1(o) |
| `ELD` | 49 CFR 395 Subpart B |

Violation rules → citation:

| Engine rule | Citation |
|-------------|----------|
| `DRIVE_11` | 49 CFR 395.3(a)(3)(i) |
| `WINDOW_14` | 49 CFR 395.3(a)(2) |
| `BREAK_30` | 49 CFR 395.3(a)(3)(ii) |
| `CYCLE_60_7` | 49 CFR 395.3(b)(1) |
| `CYCLE_70_8` | 49 CFR 395.3(b)(2) |

## Default configuration

Company settings override these (Settings → HOS). Values mirror the `company_settings` column defaults.

```json
{
  "cycle": "us_70_8",
  "dayStartLocalTime": "00:00",
  "splitSleeperEnabled": true,
  "restart34Enabled": true,
  "adverseDrivingEnabled": false,
  "shortHaulEnabled": false,
  "bigDay16hEnabled": false,
  "warnThresholdsMin": {
    "drive": 60,
    "shift": 60,
    "break": 30,
    "cycle": 120
  }
}
```
