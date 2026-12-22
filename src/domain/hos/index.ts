/**
 * TruckPilot AI HOS engine — public API (docs/HOS_ENGINE.md).
 * Pure TypeScript: no I/O, no clock, no environment.
 */
export { computeHos } from "./compute";
export { explainHos, VIOLATION_LABEL } from "./explain";
export { ASSUMPTIONS, HOS_DISCLAIMER } from "./assumptions";
export {
  CFR,
  CYCLE_RULES,
  DEFAULT_HOS_CONFIG,
  HOS_RULESET_VERSION,
  NOT_APPLIED,
  SEVERITY_BANDS,
  US_PROPERTY_LIMITS,
  VIOLATION_CFR,
  VIOLATION_LOOKBACK_MIN,
  VIOLATION_RULE_DB,
  severityFor,
} from "./constants";
export { canonicalHosInput, hashHosInput } from "./hash";
export { dutyEventFromRow, dutyEventsFromRows, hosConfigFromSettings } from "./adapters";
export type { DutyEventRow, HosSettingsRow } from "./adapters";
export type * from "./types";
