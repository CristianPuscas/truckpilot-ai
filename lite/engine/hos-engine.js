/* TruckPilot HOS engine: src/domain/hos (ruleset us-property-2020.1) from truckpilot-ai @ d52eb19 (branch phase8-i18n), bundled UNCHANGED with esbuild (esm, es2020, not minified). Includes @date-fns/tz 1.5.0 (MIT). Do not edit by hand: rebuild from the TypeScript source. */

// src/domain/hos/assumptions.ts
var HOS_DISCLAIMER = "Calculations are an operational aid and have not been independently validated for regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B).";
var ASSUMPTIONS = Object.freeze([
  {
    code: "NOT_AN_ELD",
    category: "disclaimer",
    requiresVerification: true,
    text: `${HOS_DISCLAIMER} Results are not a legal compliance determination until independently validated.`
  },
  {
    code: "PROPERTY_CARRYING_ONLY",
    category: "scope",
    requiresVerification: false,
    text: "Rules for property-carrying CMV drivers only (49 CFR 395.3). Passenger-carrying rules (395.5) are not covered."
  },
  {
    code: "DAY_START",
    category: "configuration",
    requiresVerification: true,
    text: "Cycle days are carrier 24-hour periods starting at the configured local time (default midnight) in the driver's home-terminal timezone. A day start inside a DST gap moves to the first valid local time after it. Verify per carrier."
  },
  {
    code: "CYCLE_RULE",
    category: "configuration",
    requiresVerification: true,
    text: "The carrier is assumed to operate every day of the week: 70 hours / 8 days by default, 60 hours / 7 days selectable. Verify per carrier."
  },
  {
    code: "OFF_SB_COMBINE",
    category: "assumption",
    requiresVerification: true,
    text: "Off-duty and sleeper-berth time combine (consecutively) toward the 10-hour reset and the 34-hour restart."
  },
  {
    code: "BREAK_2020",
    category: "assumption",
    requiresVerification: false,
    text: "30-minute break (2020 rule): required after 8 cumulative hours of driving; satisfied by any 30 consecutive minutes of non-driving status (off duty, sleeper berth, on duty not driving, or a combination). Shorter interruptions do not add up."
  },
  {
    code: "WINDOW_NOT_EXTENDED",
    category: "assumption",
    requiresVerification: false,
    text: "Off-duty and on-duty breaks do not extend the 14-hour window; only qualifying split-sleeper periods are excluded from it. Only driving after a limit is a violation; on-duty work after the 14th hour is not."
  },
  {
    code: "SPLIT_SLEEPER_PAIRING",
    category: "assumption",
    requiresVerification: true,
    text: "Split sleeper (2020 rule): a period of at least 7 consecutive hours in the sleeper berth plus a separate period of at least 2 hours off duty, sleeper berth or a combination, totalling at least 10 hours, in either order. Only adjacent qualifying periods (rest periods of 2 h or more since the last 10-hour reset) are paired; pairs chain. The long period counts only its consecutive sleeper-berth part. Neither period counts against the 14 hours and limits are recalculated from the end of the first period. A 10-hour reset is never used as a split period. Verify against the FMCSA split-sleeper guidance examples."
  },
  {
    code: "SPLIT_PENDING_CONSERVATIVE",
    category: "assumption",
    requiresVerification: true,
    text: "Until a split pair is complete, current clocks use the normal calculation (the pending period is not excluded). This is conservative. Past driving is evaluated with every pair known at the time of calculation; a 14-hour violation that a pending period could still cure is marked provisional."
  },
  {
    code: "RESTART_34",
    category: "assumption",
    requiresVerification: false,
    text: "A 34-hour restart is any 34 or more consecutive hours off duty / sleeper berth and sets cycle hours to zero at its end. The suspended 2013 provisions (two 1\u20135 a.m. periods, once per 168 hours) are not applied."
  },
  {
    code: "ADVERSE_DRIVING",
    category: "configuration",
    requiresVerification: true,
    text: "Adverse driving conditions (395.1(b)(1)): when enabled, the 11- and 14-hour limits are extended by up to 2 hours for a shift that contains a driving event manually flagged as adverse. The engine does not judge whether conditions qualified; Safety must review every use."
  },
  {
    code: "SHORT_HAUL_NOT_IMPLEMENTED",
    category: "not_implemented",
    requiresVerification: true,
    text: "Short-haul 150 air-mile exception (395.1(e)(1)) and the 16-hour big-day exception (395.1(o)) are reserved toggles, not implemented; when enabled they are listed in notApplied and calculations are unchanged."
  },
  {
    code: "OTHER_EXCEPTIONS_OUT_OF_SCOPE",
    category: "out_of_scope",
    requiresVerification: false,
    text: "Out of scope: agricultural (395.1(k)), oilfield and construction/ground-water drilling 24-hour restarts (395.1(d)), Alaska/Hawaii (395.1(h)/(i)), emergency relief (390.23), and state intrastate variations."
  },
  {
    code: "PC_YM_TRUSTED",
    category: "assumption",
    requiresVerification: true,
    text: "Personal conveyance is counted as off duty and yard moves as on duty not driving, as entered. Whether each use was legitimate is a Safety review item."
  },
  {
    code: "TEAM_PASSENGER_SEAT",
    category: "not_implemented",
    requiresVerification: true,
    text: "Team driving: each driver's log is calculated on its own. The provision allowing up to 2 hours in the passenger seat as off duty is not implemented; passenger-seat time is treated as entered."
  },
  {
    code: "UNKNOWN_INITIAL_STATUS",
    category: "assumption",
    requiresVerification: false,
    text: "The status before the first known event is unknown. For the 11/14-hour and break clocks it is treated as off duty (the first event starts a fresh shift); it is not treated as a 34-hour restart, and on-duty hours before the first event are unknown (counted as zero). Such results are flagged insufficient_history and cycle numbers are unverified."
  },
  {
    code: "INPUT_NORMALIZATION",
    category: "assumption",
    requiresVerification: false,
    text: "Events are sorted by time (then id). Events after the calculation time are ignored and flagged. Events with the same id are kept once; events with the same timestamp keep only the last one in (time, id) order. Consecutive identical statuses are merged."
  },
  {
    code: "ROUNDING",
    category: "assumption",
    requiresVerification: false,
    text: "Times are computed in milliseconds. Remaining minutes are rounded down and used minutes are rounded up (conservative)."
  },
  {
    code: "CYCLE_PROJECTION",
    category: "assumption",
    requiresVerification: false,
    text: "Projected cycle availability assumes no further on-duty time after the calculation time; rows are projections, not actual hours. cycleExhaustedAt assumes continuous on-duty time from now and includes hours regained at day starts."
  },
  {
    code: "VIOLATION_SCOPE",
    category: "assumption",
    requiresVerification: false,
    text: "Violations are evaluated over the supplied events and reported for the last 8 days. Cycle checks for driving near the start of the supplied history may be undercounted when earlier events are missing."
  },
  {
    code: "SEVERITY_TRIAGE",
    category: "assumption",
    requiresVerification: false,
    text: "Violation severity is an operational triage band by driving minutes past the limit (\u226415 low, \u226460 medium, \u2264180 high, otherwise critical), not a regulatory classification."
  },
  {
    code: "CFR_CITATIONS",
    category: "disclaimer",
    requiresVerification: true,
    text: "Paragraph-level CFR citations shown in the UI must be verified before release."
  }
]);

// src/domain/hos/constants.ts
var HOS_RULESET_VERSION = "us-property-2020.1";
var MS_PER_MIN = 6e4;
var US_PROPERTY_LIMITS = Object.freeze({
  driveMin: 11 * 60,
  windowMin: 14 * 60,
  breakAfterDrivingMin: 8 * 60,
  breakMin: 30,
  resetMin: 10 * 60,
  restartMin: 34 * 60,
  splitLongSleeperMin: 7 * 60,
  splitShortMin: 2 * 60,
  splitTotalMin: 10 * 60,
  adverseExtensionMin: 2 * 60
});
var CYCLE_RULES = Object.freeze({
  us_60_7: { limitMin: 60 * 60, windowDays: 7, violation: "CYCLE_60_7" },
  us_70_8: { limitMin: 70 * 60, windowDays: 8, violation: "CYCLE_70_8" }
});
var VIOLATION_LOOKBACK_MIN = 8 * 24 * 60;
var REQUIRED_HISTORY_MIN = 8 * 24 * 60;
var CFR = Object.freeze({
  RESET_10: "49 CFR 395.3(a)(1)",
  WINDOW_14: "49 CFR 395.3(a)(2)",
  DRIVE_11: "49 CFR 395.3(a)(3)(i)",
  BREAK_30: "49 CFR 395.3(a)(3)(ii)",
  CYCLE_60_7: "49 CFR 395.3(b)(1)",
  CYCLE_70_8: "49 CFR 395.3(b)(2)",
  RESTART_34: "49 CFR 395.3(c)",
  SPLIT_SLEEPER: "49 CFR 395.1(g)(1)(ii)",
  ADVERSE: "49 CFR 395.1(b)(1)",
  SHORT_HAUL: "49 CFR 395.1(e)(1)",
  BIG_DAY: "49 CFR 395.1(o)",
  ELD: "49 CFR 395 Subpart B"
});
var VIOLATION_CFR = Object.freeze({
  DRIVE_11: CFR.DRIVE_11,
  WINDOW_14: CFR.WINDOW_14,
  BREAK_30: CFR.BREAK_30,
  CYCLE_60_7: CFR.CYCLE_60_7,
  CYCLE_70_8: CFR.CYCLE_70_8
});
var VIOLATION_RULE_DB = Object.freeze({
  DRIVE_11: "hos_11_hour_driving",
  WINDOW_14: "hos_14_hour_window",
  BREAK_30: "hos_30_min_break",
  CYCLE_60_7: "hos_60_7_cycle",
  CYCLE_70_8: "hos_70_8_cycle"
});
var SEVERITY_BANDS = Object.freeze([
  { maxOverByMin: 15, severity: "low" },
  { maxOverByMin: 60, severity: "medium" },
  { maxOverByMin: 180, severity: "high" },
  { maxOverByMin: Number.POSITIVE_INFINITY, severity: "critical" }
]);
function severityFor(overByMin) {
  return SEVERITY_BANDS.find((band) => overByMin <= band.maxOverByMin)?.severity ?? "critical";
}
var DEFAULT_HOS_CONFIG = Object.freeze({
  cycle: "us_70_8",
  dayStartLocalTime: "00:00",
  splitSleeperEnabled: true,
  restart34Enabled: true,
  adverseDrivingEnabled: false,
  shortHaulEnabled: false,
  bigDay16hEnabled: false,
  warnThresholdsMin: Object.freeze({ drive: 60, shift: 60, break: 30, cycle: 120 })
});
var NOT_APPLIED = Object.freeze({
  SHORT_HAUL: "short_haul_150_air_mile",
  BIG_DAY: "big_day_16h"
});

// src/domain/hos/normalize.ts
var STATUSES = /* @__PURE__ */ new Set(["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"]);
var SPECIALS = /* @__PURE__ */ new Set(["none", "personal_conveyance", "yard_move"]);
function compareEvents(a, b) {
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  if (a.status !== b.status) return a.status < b.status ? -1 : 1;
  if (a.special !== b.special) return a.special < b.special ? -1 : 1;
  return Number(a.adverse) - Number(b.adverse);
}
function sameContent(a, b) {
  return a.startedAt === b.startedAt && a.status === b.status && a.special === b.special && a.adverse === b.adverse;
}
function cleanEvents(events) {
  const issues = [];
  const valid = [];
  const invalidIds = [];
  for (const raw of events) {
    const e = raw;
    if (!e || typeof e.id !== "string" || e.id.length === 0 || typeof e.status !== "string" || !STATUSES.has(e.status) || typeof e.startedAt !== "number" || !Number.isFinite(e.startedAt) || e.specialCategory !== void 0 && !SPECIALS.has(e.specialCategory)) {
      invalidIds.push(e && typeof e.id === "string" ? e.id : "?");
      continue;
    }
    valid.push({
      id: e.id,
      status: e.status,
      startedAt: e.startedAt,
      special: e.specialCategory ?? "none",
      adverse: e.adverseDriving === true
    });
  }
  if (invalidIds.length > 0) {
    issues.push({
      code: "invalid_event",
      severity: "error",
      message: `${invalidIds.length} event(s) had a missing id, unknown status or invalid time and were ignored.`,
      eventIds: invalidIds.sort()
    });
  }
  valid.sort(compareEvents);
  const seen = /* @__PURE__ */ new Map();
  const deduped = [];
  const dupIds = [];
  const conflictIds = [];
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
      eventIds: dupIds
    });
  }
  if (conflictIds.length > 0) {
    issues.push({
      code: "conflicting_duplicate_id",
      severity: "warning",
      message: `${conflictIds.length} event id(s) appeared more than once with different content; the earliest version was kept.`,
      eventIds: conflictIds
    });
  }
  return { events: deduped, issues };
}
function normalizeEvents(events, now) {
  const { events: cleaned, issues } = cleanEvents(events);
  const future = cleaned.filter((e) => e.startedAt > now);
  if (future.length > 0) {
    issues.push({
      code: "future_event",
      severity: "warning",
      message: `${future.length} event(s) start after the calculation time and were ignored.`,
      eventIds: future.map((e) => e.id)
    });
  }
  const current = cleaned.filter((e) => e.startedAt <= now);
  const inconsistent = [];
  const adverseIgnored = [];
  const mapped = current.map((e) => {
    let status = e.status;
    let special = e.special;
    if (special === "personal_conveyance") {
      if (status !== "off_duty") {
        inconsistent.push(e.id);
        special = "none";
      }
    } else if (special === "yard_move") {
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
      eventIds: inconsistent
    });
  }
  if (adverseIgnored.length > 0) {
    issues.push({
      code: "adverse_flag_on_non_driving",
      severity: "info",
      message: `${adverseIgnored.length} non-driving event(s) carried an adverse-driving flag, which was ignored.`,
      eventIds: adverseIgnored
    });
  }
  const byTime = [];
  const sameTimeIds = [];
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
      eventIds: sameTimeIds
    });
  }
  const segments = [];
  const collapsedIds = [];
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
      eventIds: collapsedIds
    });
  }
  return { segments, issues, firstStart: segments.length > 0 ? segments[0].start : null };
}
var isRest = (status) => status === "off_duty" || status === "sleeper_berth";

// src/domain/hos/rest-periods.ts
var minutes = (m) => m * MS_PER_MIN;
function pairCandidates(a, b, limits) {
  const longMs = minutes(limits.splitLongSleeperMin);
  const shortMs = minutes(limits.splitShortMin);
  const totalMs = minutes(limits.splitTotalMin);
  const len = (iv) => iv.end - iv.start;
  const attempt = (longP, shortP, longFirst) => {
    if (!longP || !shortP) return null;
    if (len(longP) < longMs || len(shortP) < shortMs || len(longP) + len(shortP) < totalMs) return null;
    const first = longFirst ? longP : shortP;
    const second = longFirst ? shortP : longP;
    return { first: { start: first.start, end: first.end }, second: { start: second.start, end: second.end } };
  };
  return attempt(a.sbRun, b, true) ?? attempt(b.sbRun, a, false);
}
function buildTimeline(segments, now, limits, options) {
  const firstStart = segments.length > 0 ? segments[0].start : null;
  const restBlocks = [];
  const nonDrivingRuns = [];
  let i = 0;
  while (i < segments.length) {
    const seg = segments[i];
    if (!isRest(seg.status)) {
      i++;
      continue;
    }
    let j = i;
    let sbRun = null;
    let run = null;
    while (j < segments.length && isRest(segments[j].status)) {
      const s = segments[j];
      if (s.status === "sleeper_berth") {
        run = run ? { start: run.start, end: s.end } : { start: s.start, end: s.end };
        if (!sbRun || run.end - run.start > sbRun.end - sbRun.start) sbRun = run;
      } else {
        run = null;
      }
      j++;
    }
    const start = seg.start;
    const end = segments[j - 1].end;
    const durationMs = end - start;
    const leading = i === 0;
    restBlocks.push({
      start,
      end,
      durationMs,
      ongoing: j === segments.length,
      leading,
      sbRun,
      isReset: leading || durationMs >= minutes(limits.resetMin),
      isRestart: options.restart34Enabled && durationMs >= minutes(limits.restartMin)
    });
    i = j;
  }
  i = 0;
  while (i < segments.length) {
    if (segments[i].status === "driving") {
      i++;
      continue;
    }
    let j = i;
    while (j < segments.length && segments[j].status !== "driving") j++;
    nonDrivingRuns.push({ start: segments[i].start, end: segments[j - 1].end, leading: i === 0 });
    i = j;
  }
  const resets = restBlocks.filter((b) => b.isReset);
  const shiftStarts = [];
  if (firstStart !== null && !isRest(segments[0].status)) shiftStarts.push({ start: firstStart, reset: null });
  for (const r of resets) shiftStarts.push({ start: r.end, reset: r });
  const shortMs = minutes(limits.splitShortMin);
  const shifts = shiftStarts.map((s, k) => {
    const next = shiftStarts[k + 1];
    const limit = next ? next.reset.start : Number.POSITIVE_INFINITY;
    const candidates = options.splitSleeperEnabled ? restBlocks.filter((b) => !b.isReset && b.start > s.start && b.start < limit && b.durationMs >= shortMs) : [];
    const pairs = [];
    for (let k2 = 0; k2 + 1 < candidates.length; k2++) {
      const p = pairCandidates(candidates[k2], candidates[k2 + 1], limits);
      pairs.push(p ? { ...p, firstIdx: k2, secondIdx: k2 + 1 } : null);
    }
    return { start: s.start, reset: s.reset, candidates, pairs };
  });
  return {
    segments,
    now,
    firstStart,
    limits,
    restBlocks,
    nonDrivingRuns,
    shifts,
    restarts: restBlocks.filter((b) => b.isRestart)
  };
}
function timeIn(tl, a, b, which) {
  if (b <= a) return 0;
  let total = 0;
  for (const seg of tl.segments) {
    if (seg.end <= a) continue;
    if (seg.start >= b) break;
    const match = which === "driving" ? seg.status === "driving" : seg.status === "driving" || seg.status === "on_duty_not_driving";
    if (match) total += Math.min(seg.end, b) - Math.max(seg.start, a);
  }
  return total;
}
function lastRestartEndAt(tl, t) {
  let result = null;
  for (const r of tl.restarts) {
    if (r.start + minutes(tl.limits.restartMin) <= t) result = Math.min(r.end, t);
  }
  return result;
}

// node_modules/@date-fns/tz/tzName/index.js
function tzName(timeZone, date, format = "long") {
  return new Intl.DateTimeFormat("en-US", {
    // Enforces engine to render the time. Without the option JavaScriptCore omits it.
    hour: "numeric",
    timeZone,
    timeZoneName: format
  }).format(date).split(/\s/g).slice(2).join(" ");
}

// node_modules/@date-fns/tz/tzOffset/index.js
var offsetFormatCache = {};
var offsetCache = {};
function tzOffset(timeZone, date) {
  try {
    const format = offsetFormatCache[timeZone] || (offsetFormatCache[timeZone] = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset"
    }).format);
    const offsetStr = format(date).split("GMT")[1];
    if (offsetStr in offsetCache) return offsetCache[offsetStr];
    return calcOffset(offsetStr, offsetStr.split(":"));
  } catch {
    if (timeZone in offsetCache) return offsetCache[timeZone];
    const captures = timeZone?.match(offsetRe);
    if (captures) return calcOffset(timeZone, captures.slice(1));
    return NaN;
  }
}
var offsetRe = /([+-]\d\d):?(\d\d)?/;
function calcOffset(cacheStr, values) {
  const hours = +(values[0] || 0);
  const minutes2 = +(values[1] || 0);
  const seconds = +(values[2] || 0) / 60;
  return offsetCache[cacheStr] = hours * 60 + minutes2 > 0 ? hours * 60 + minutes2 + seconds : hours * 60 - minutes2 - seconds;
}

// node_modules/@date-fns/tz/date/mini.js
var TZDateMini = class _TZDateMini extends Date {
  //#region static
  constructor(...args) {
    super();
    if (args.length > 1 && typeof args[args.length - 1] === "string") {
      this.timeZone = args.pop();
    }
    this.internal = /* @__PURE__ */ new Date();
    if (isNaN(tzOffset(this.timeZone, this))) {
      this.setTime(NaN);
    } else {
      if (!args.length) {
        this.setTime(Date.now());
      } else if (typeof args[0] === "number" && (args.length === 1 || args.length === 2 && typeof args[1] !== "number")) {
        this.setTime(args[0]);
      } else if (typeof args[0] === "string") {
        this.setTime(+new Date(args[0]));
      } else if (args[0] instanceof Date) {
        this.setTime(+args[0]);
      } else {
        this.setTime(+new Date(...args));
        adjustToSystemTZ(this, args);
      }
    }
  }
  static tz(tz, ...args) {
    return args.length ? new _TZDateMini(...args, tz) : new _TZDateMini(Date.now(), tz);
  }
  //#endregion
  //#region time zone
  withTimeZone(timeZone) {
    return new _TZDateMini(+this, timeZone);
  }
  getTimezoneOffset() {
    const offset = -tzOffset(this.timeZone, this);
    return offset > 0 ? Math.floor(offset) : Math.ceil(offset);
  }
  //#endregion
  //#region time
  setTime(_time) {
    Date.prototype.setTime.apply(this, arguments);
    syncToInternal(this);
    return +this;
  }
  //#endregion
  //#region date-fns integration
  [/* @__PURE__ */ Symbol.for("constructDateFrom")](date) {
    return new _TZDateMini(+new Date(date), this.timeZone);
  }
  //#endregion
};
var re = /^(get|set)(?!UTC)/;
Object.getOwnPropertyNames(Date.prototype).forEach((method) => {
  if (!re.test(method)) return;
  const utcMethod = method.replace(re, "$1UTC");
  if (!TZDateMini.prototype[utcMethod]) return;
  if (method.startsWith("get")) {
    TZDateMini.prototype[method] = function() {
      return this.internal[utcMethod]();
    };
  } else {
    TZDateMini.prototype[method] = function() {
      Date.prototype[utcMethod].apply(this.internal, arguments);
      syncFromInternal(this);
      return +this;
    };
    TZDateMini.prototype[utcMethod] = function() {
      Date.prototype[utcMethod].apply(this, arguments);
      syncToInternal(this);
      return +this;
    };
  }
});
function syncToInternal(date) {
  date.internal.setTime(+date);
  date.internal.setUTCSeconds(date.internal.getUTCSeconds() - // Round after converting minutes to seconds to avoid fractional offset
  // precision errors from historical offsets.
  Math.round(-tzOffset(date.timeZone, date) * 60));
}
function syncFromInternal(date) {
  Date.prototype.setFullYear.call(date, date.internal.getUTCFullYear(), date.internal.getUTCMonth(), date.internal.getUTCDate());
  Date.prototype.setHours.call(date, date.internal.getUTCHours(), date.internal.getUTCMinutes(), date.internal.getUTCSeconds(), date.internal.getUTCMilliseconds());
  adjustToSystemTZ(date);
}
function adjustToSystemTZ(date, constructorArgs) {
  const expectedInternalTime = Array.isArray(constructorArgs) ? constructorArgsToInternalTime(constructorArgs) : +date.internal;
  const offsetWithSeconds = tzOffset(date.timeZone, date);
  const offset = offsetWithSeconds > 0 ? Math.floor(offsetWithSeconds) : Math.ceil(offsetWithSeconds);
  const prevHour = /* @__PURE__ */ new Date(+date);
  prevHour.setUTCHours(prevHour.getUTCHours() - 1);
  const systemOffset = -(/* @__PURE__ */ new Date(+date)).getTimezoneOffset();
  const prevHourSystemOffset = -(/* @__PURE__ */ new Date(+prevHour)).getTimezoneOffset();
  const systemDSTChange = systemOffset - prevHourSystemOffset;
  let systemOffsetForDiff = systemOffset;
  if (systemDSTChange && systemOffset !== offset) {
    const systemHour = Date.prototype.getHours.apply(date);
    const expectedHour = Array.isArray(constructorArgs) ? constructorArgs[3] || 0 : date.internal.getUTCHours();
    if (systemHour !== expectedHour) {
      const testDate = /* @__PURE__ */ new Date(+date);
      const testOffsetDiff = systemOffset - offset;
      if (testOffsetDiff) testDate.setUTCMinutes(testDate.getUTCMinutes() + testOffsetDiff);
      const testOffsetWithSeconds = tzOffset(date.timeZone, testDate);
      const testOffset = testOffsetWithSeconds > 0 ? Math.floor(testOffsetWithSeconds) : Math.ceil(testOffsetWithSeconds);
      if (testOffset === offset) systemOffsetForDiff = prevHourSystemOffset;
    }
  }
  const offsetDiff = systemOffsetForDiff - offset;
  if (offsetDiff)
    Date.prototype.setUTCMinutes.call(date, Date.prototype.getUTCMinutes.call(date) + offsetDiff);
  const systemDate = /* @__PURE__ */ new Date(+date);
  systemDate.setUTCSeconds(0);
  const systemSecondsOffset = systemOffset > 0 ? systemDate.getSeconds() : (systemDate.getSeconds() - 60) % 60;
  const secondsOffset = Math.round(-(tzOffset(date.timeZone, date) * 60)) % 60;
  if (secondsOffset || systemSecondsOffset)
    Date.prototype.setUTCSeconds.call(date, Date.prototype.getUTCSeconds.call(date) + secondsOffset + systemSecondsOffset);
  const postOffsetWithSeconds = tzOffset(date.timeZone, date);
  const postOffset = postOffsetWithSeconds > 0 ? Math.floor(postOffsetWithSeconds) : Math.ceil(postOffsetWithSeconds);
  const postSystemOffset = -(/* @__PURE__ */ new Date(+date)).getTimezoneOffset();
  const postOffsetDiff = postSystemOffset - postOffset;
  const offsetChanged = postOffset !== offset;
  const postDiff = postOffsetDiff - offsetDiff;
  const targetDSTShift = postOffset - offset;
  const postOffsetCandidate = expectedInternalTime - postOffset * 60 * 1e3;
  const normalizedTargetDSTGap = targetDSTShift > 0 && targetInternalTime(date) - expectedInternalTime === targetDSTShift * 60 * 1e3 && targetInternalTime(date, postOffsetCandidate) !== expectedInternalTime;
  if (offsetChanged && postDiff && !normalizedTargetDSTGap) {
    Date.prototype.setUTCMinutes.call(date, Date.prototype.getUTCMinutes.call(date) + postDiff);
    const newOffsetWithSeconds = tzOffset(date.timeZone, date);
    const newOffset = newOffsetWithSeconds > 0 ? Math.floor(newOffsetWithSeconds) : Math.ceil(newOffsetWithSeconds);
    const offsetChange = postOffset - newOffset;
    if (offsetChange && postDiff < 0) {
      Date.prototype.setUTCMinutes.call(date, Date.prototype.getUTCMinutes.call(date) + offsetChange);
    }
  }
  syncToInternal(date);
  const expectedTime = constructorArgs ? expectedInternalTime : expectedInternalTime + secondsOffset * 1e3;
  const drift = expectedTime - +date.internal;
  if (drift && Math.abs(drift) < 30 * 60 * 1e3) {
    Date.prototype.setTime.call(date, +date + drift);
    syncToInternal(date);
  }
}
function constructorArgsToInternalTime(args) {
  return Date.UTC(args[0], args.length > 1 ? args[1] : 0, args.length > 2 ? args[2] : 1, ...args.slice(3));
}
function targetInternalTime(date, time) {
  const internal = new Date(time ?? +date);
  internal.setUTCSeconds(internal.getUTCSeconds() - Math.round(-tzOffset(date.timeZone, internal) * 60));
  return +internal;
}

// node_modules/@date-fns/tz/date/index.js
var TZDate = class _TZDate extends TZDateMini {
  //#region static
  static tz(tz, ...args) {
    return args.length ? new _TZDate(...args, tz) : new _TZDate(Date.now(), tz);
  }
  //#endregion
  //#region representation
  toISOString() {
    const [sign, hours, minutes2] = this.tzComponents();
    const tz = `${sign}${hours}:${minutes2}`;
    return this.internal.toISOString().slice(0, -1) + tz;
  }
  toString() {
    return `${this.toDateString()} ${this.toTimeString()}`;
  }
  toDateString() {
    const [day, date, month, year] = this.internal.toUTCString().split(" ");
    return `${day?.slice(0, -1)} ${month} ${date} ${year}`;
  }
  toTimeString() {
    const time = this.internal.toUTCString().split(" ")[4];
    const [sign, hours, minutes2] = this.tzComponents();
    return `${time} GMT${sign}${hours}${minutes2} (${tzName(this.timeZone, this)})`;
  }
  toLocaleString(locales, options) {
    return Date.prototype.toLocaleString.call(this, locales, {
      ...options,
      timeZone: options?.timeZone || this.timeZone
    });
  }
  toLocaleDateString(locales, options) {
    return Date.prototype.toLocaleDateString.call(this, locales, {
      ...options,
      timeZone: options?.timeZone || this.timeZone
    });
  }
  toLocaleTimeString(locales, options) {
    return Date.prototype.toLocaleTimeString.call(this, locales, {
      ...options,
      timeZone: options?.timeZone || this.timeZone
    });
  }
  //#endregion
  //#region private
  tzComponents() {
    const offset = this.getTimezoneOffset();
    const sign = offset > 0 ? "-" : "+";
    const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
    const minutes2 = String(Math.abs(offset) % 60).padStart(2, "0");
    return [sign, hours, minutes2];
  }
  //#endregion
  withTimeZone(timeZone) {
    return new _TZDate(+this, timeZone);
  }
  //#region date-fns integration
  [/* @__PURE__ */ Symbol.for("constructDateFrom")](date) {
    return new _TZDate(+new Date(date), this.timeZone);
  }
  //#endregion
};

// src/domain/hos/time.ts
var ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
var DAY_START = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
var HOUR_MS = 36e5;
var TIME_CACHE_LIMITS = { zoneHours: 8192, dayStarts: 8192, timeZones: 256 };
var validTimeZones = /* @__PURE__ */ new Map();
function isValidTimeZone(timeZone) {
  if (typeof timeZone !== "string" || timeZone.length === 0) return false;
  const known = validTimeZones.get(timeZone);
  if (known !== void 0) return known;
  let valid = true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    valid = false;
  }
  if (validTimeZones.size >= TIME_CACHE_LIMITS.timeZones) validTimeZones.clear();
  validTimeZones.set(timeZone, valid);
  return valid;
}
function lookupZone(timeZone, t) {
  const date = new Date(t);
  return { offsetMs: -Math.round(-tzOffset(timeZone, date) * 60) * 1e3, abbr: tzName(timeZone, date, "short") };
}
var zoneHours = /* @__PURE__ */ new Map();
function zoneAt(timeZone, t) {
  const hour = Math.floor(t / HOUR_MS);
  const key = `${timeZone}|${hour}`;
  let entry = zoneHours.get(key);
  if (entry === void 0) {
    const first = lookupZone(timeZone, hour * HOUR_MS);
    const last = lookupZone(timeZone, hour * HOUR_MS + HOUR_MS - 1);
    entry = first.offsetMs === last.offsetMs && first.abbr === last.abbr ? first : null;
    if (zoneHours.size >= TIME_CACHE_LIMITS.zoneHours) zoneHours.clear();
    zoneHours.set(key, entry);
  }
  return entry ?? lookupZone(timeZone, t);
}
var dayStarts = /* @__PURE__ */ new Map();
function localWallToEpoch(timeZone, isoDate, hh, mm) {
  const key = `${timeZone}|${hh}:${mm}|${isoDate}`;
  const cached = dayStarts.get(key);
  if (cached !== void 0) return cached;
  const match = ISO_DATE.exec(isoDate);
  if (!match) throw new RangeError(`Invalid date ${isoDate}`);
  const ms = new TZDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hh, mm, 0, 0, timeZone).getTime();
  if (dayStarts.size >= TIME_CACHE_LIMITS.dayStarts) dayStarts.clear();
  dayStarts.set(key, ms);
  return ms;
}
function parseDayStart(value) {
  const match = typeof value === "string" ? DAY_START.exec(value) : null;
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
function dayNumber(isoDate) {
  const match = ISO_DATE.exec(isoDate);
  if (!match) throw new RangeError(`Invalid date ${isoDate}`);
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 864e5);
}
function addDays(isoDate, days) {
  return new Date((dayNumber(isoDate) + days) * 864e5).toISOString().slice(0, 10);
}
function toIso(ms) {
  return new Date(ms).toISOString();
}
function floorMin(ms) {
  return ms <= 0 ? 0 : Math.floor(ms / MS_PER_MIN);
}
function ceilMin(ms) {
  return ms <= 0 ? 0 : Math.ceil(ms / MS_PER_MIN);
}
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var pad = (n) => n.toString().padStart(2, "0");
function wallClock(timeZone, t) {
  const zone = zoneAt(timeZone, t);
  return { wall: new Date(t + zone.offsetMs), abbr: zone.abbr };
}
function makeCalendar(timeZone, dayStartMinutes) {
  const hh = Math.floor(dayStartMinutes / 60);
  const mm = dayStartMinutes % 60;
  const dayStart = (isoDate) => localWallToEpoch(timeZone, isoDate, hh, mm);
  const localDate = (t) => {
    const { wall } = wallClock(timeZone, t);
    return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
  };
  const dayOf = (t) => {
    let date = localDate(t);
    while (dayStart(date) > t) date = addDays(date, -1);
    while (dayStart(addDays(date, 1)) <= t) date = addDays(date, 1);
    return date;
  };
  const formatLocal = (t) => {
    const { wall, abbr } = wallClock(timeZone, t);
    return `${WEEKDAYS[wall.getUTCDay()]} ${MONTHS[wall.getUTCMonth()]} ${wall.getUTCDate()}, ${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())} ${abbr}`;
  };
  return { timeZone, dayStart, dayOf, formatLocal };
}

// src/domain/hos/cycle.ts
function cycleContext(tl, cal, rule) {
  const def = CYCLE_RULES[rule];
  return { tl, cal, rule, limitMs: def.limitMin * MS_PER_MIN, windowDays: def.windowDays };
}
function windowStartAt(ctx, t) {
  return ctx.cal.dayStart(addDays(ctx.cal.dayOf(t), -(ctx.windowDays - 1)));
}
function cycleUsedAt(ctx, t) {
  const restart = lastRestartEndAt(ctx.tl, t);
  const from = Math.max(windowStartAt(ctx, t), restart ?? Number.NEGATIVE_INFINITY);
  return timeIn(ctx.tl, from, t, "on_duty");
}
function dailyRecap(ctx) {
  const { tl, cal } = ctx;
  const now = tl.now;
  const today = cal.dayOf(now);
  const restart = lastRestartEndAt(tl, now);
  const rows = [];
  for (let k = ctx.windowDays - 1; k >= 0; k--) {
    const date = addDays(today, -k);
    const ds = cal.dayStart(date);
    const de = cal.dayStart(addDays(date, 1));
    const to = Math.min(de, now);
    const ms = { driving: 0, on_duty_not_driving: 0, off_duty: 0, sleeper_berth: 0, pc: 0, ym: 0 };
    for (const seg of tl.segments) {
      if (seg.end <= ds) continue;
      if (seg.start >= to) break;
      const d = Math.min(seg.end, to) - Math.max(seg.start, ds);
      ms[seg.status] += d;
      if (seg.special === "personal_conveyance") ms.pc += d;
      if (seg.special === "yard_move") ms.ym += d;
    }
    const onDutyMs = ms.driving + ms.on_duty_not_driving;
    const counted = restart === null ? onDutyMs : timeIn(tl, Math.max(ds, restart), to, "on_duty");
    const first = tl.firstStart;
    const coverage = first === null || first >= to ? "none" : first > ds ? "partial" : "full";
    rows.push({
      kind: "actual",
      date,
      startsAt: toIso(ds),
      endsAt: toIso(de),
      dayLengthMin: Math.round((de - ds) / MS_PER_MIN),
      driveMin: ceilMin(ms.driving),
      onDutyNotDrivingMin: ceilMin(ms.on_duty_not_driving),
      offDutyMin: floorMin(ms.off_duty),
      sleeperMin: floorMin(ms.sleeper_berth),
      personalConveyanceMin: floorMin(ms.pc),
      yardMoveMin: ceilMin(ms.ym),
      onDutyTotalMin: ceilMin(onDutyMs),
      countedOnDutyMin: ceilMin(counted),
      coverage,
      isToday: k === 0,
      isBeforeRestart: restart !== null && de <= restart
    });
  }
  return rows;
}
function cycleExhaustedAt(ctx) {
  const { tl, cal } = ctx;
  const now = tl.now;
  const restart = lastRestartEndAt(tl, now) ?? Number.NEGATIVE_INFINITY;
  let a = now;
  for (let guard = 0; guard < ctx.windowDays + 2; guard++) {
    const day = cal.dayOf(a);
    const b = cal.dayStart(addDays(day, 1));
    const ws = cal.dayStart(addDays(day, -(ctx.windowDays - 1)));
    const from = Math.max(ws, restart);
    const usedA = timeIn(tl, from, now, "on_duty") + (a - Math.max(now, from));
    if (usedA >= ctx.limitMs) return a;
    if (usedA + (b - a) >= ctx.limitMs) return a + (ctx.limitMs - usedA);
    a = b;
  }
  return a;
}

// src/domain/format/duration.ts
function toWholeMinutes(minutes2) {
  if (!Number.isFinite(minutes2)) {
    throw new RangeError(`Invalid duration: ${minutes2}`);
  }
  return Math.sign(minutes2) * Math.round(Math.abs(minutes2));
}
var DURATION_UNITS = {
  en: { h: "h", m: "m", space: "" },
  ro: { h: "h", m: "min", space: " " },
  ru: { h: "\u0447", m: "\u043C\u0438\u043D", space: " " }
};
function unitsFor(locale) {
  return DURATION_UNITS[locale.split("-")[0] ?? "en"] ?? DURATION_UNITS.en;
}
function formatDuration(minutes2, options = {}, locale = "en-US") {
  let total = toWholeMinutes(minutes2);
  if (total < 0 && !options.allowNegative) total = 0;
  const sign = total < 0 ? "-" : "";
  const abs = Math.abs(total);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const u = unitsFor(locale);
  if (h === 0) return `${sign}${m}${u.space}${u.m}`;
  if (m === 0) return `${sign}${h}${u.space}${u.h}`;
  return `${sign}${h}${u.space}${u.h} ${m}${u.space}${u.m}`;
}

// src/domain/hos/explain.ts
var CLOCK_LABEL = {
  drive: "11-hour driving limit",
  shift: "14-hour window",
  break: "30-minute break requirement",
  cycle: "cycle limit"
};
var VIOLATION_LABEL = Object.freeze({
  DRIVE_11: "11-hour driving limit",
  WINDOW_14: "14-hour window",
  BREAK_30: "30-minute break",
  CYCLE_60_7: "60-hour/7-day cycle",
  CYCLE_70_8: "70-hour/8-day cycle"
});
var STATUS_LABEL = {
  off_duty: "off duty",
  sleeper_berth: "in the sleeper berth",
  driving: "driving",
  on_duty_not_driving: "on duty (not driving)"
};
function explainHos(r) {
  const cal = makeCalendar(r.timezone, 0);
  const at = (iso) => cal.formatLocal(Date.parse(iso));
  const dur = (min) => formatDuration(min);
  const cycleName = r.cycle.rule === "us_60_7" ? "60-hour/7-day" : "70-hour/8-day";
  const reasons = [];
  const noData = r.currentStatus === null;
  if (noData) {
    reasons.push({
      code: "NO_DATA",
      severity: "warning",
      text: "No duty-status events are on record, so the clocks assume a full rest. Add duty events to get real numbers."
    });
  }
  if (r.canDrive) {
    const limiting = r.limitingFactor ?? "drive";
    reasons.push({
      code: "CAN_DRIVE",
      severity: "info",
      clock: limiting,
      minutes: r.clocks.availableBeforeBreakMin,
      text: `Can drive ${dur(r.clocks.availableBeforeBreakMin)} now, limited by the ${CLOCK_LABEL[limiting]}. Driving ${dur(r.clocks.driveRemainingMin)}, window ${dur(r.clocks.shiftRemainingMin)}, until break ${dur(r.clocks.breakRemainingMin)}, cycle ${dur(r.clocks.cycleRemainingMin)}.`
    });
  } else {
    for (const b of r.blockers) {
      if (b === "drive") {
        reasons.push({
          code: "DRIVE_LIMIT_REACHED",
          severity: "critical",
          clock: "drive",
          cfr: CFR.DRIVE_11,
          minutes: r.shift.drivenMin,
          text: `Driving limit reached: ${dur(r.shift.drivenMin)} driven of ${dur(r.shift.driveLimitMin)} since ${r.shift.anchorAt ? at(r.shift.anchorAt) : "the shift start"}. A 10-hour reset is needed.`
        });
      } else if (b === "shift") {
        reasons.push({
          code: "SHIFT_EXPIRED",
          severity: "critical",
          clock: "shift",
          cfr: CFR.WINDOW_14,
          at: r.timestamps.shiftEndsAt ?? void 0,
          text: `The ${dur(r.shift.windowLimitMin)} window ${r.timestamps.shiftEndsAt ? `ended at ${at(r.timestamps.shiftEndsAt)}` : "has ended"}. Off-duty time does not extend it; a 10-hour reset is needed before driving.`
        });
      } else if (b === "break") {
        reasons.push({
          code: "BREAK_REQUIRED",
          severity: "critical",
          clock: "break",
          cfr: CFR.BREAK_30,
          text: "8 hours of driving without a 30-minute interruption: take 30 consecutive minutes off duty, in the sleeper berth or on duty not driving before driving again."
        });
      } else {
        reasons.push({
          code: "CYCLE_EXHAUSTED",
          severity: "critical",
          clock: "cycle",
          cfr: r.cycle.rule === "us_60_7" ? CFR.CYCLE_60_7 : CFR.CYCLE_70_8,
          minutes: r.cycle.usedMin,
          text: `The ${cycleName} limit is used up (${dur(r.cycle.usedMin)} on duty in the window). Hours return as days leave the window, or after a 34-hour restart${r.restart34.enabled ? "" : " (restart disabled in settings)"}.`
        });
      }
    }
    if (r.timestamps.earliestDriveAt) {
      reasons.push({
        code: "EARLIEST_DRIVE",
        severity: "warning",
        at: r.timestamps.earliestDriveAt,
        minutes: r.untilMin.earliestDrive ?? void 0,
        text: `Earliest driving time if the driver stays off duty: ${at(r.timestamps.earliestDriveAt)} (in ${dur(r.untilMin.earliestDrive ?? 0)}).`
      });
    }
  }
  for (const w of r.warnings) {
    if (w.kind === "threshold" && w.clock) {
      reasons.push({
        code: "CLOCK_LOW",
        severity: "warning",
        clock: w.clock,
        minutes: w.remainingMin,
        text: `Only ${dur(w.remainingMin ?? 0)} left on the ${CLOCK_LABEL[w.clock]} (warning at ${dur(w.thresholdMin ?? 0)}).`
      });
    }
  }
  if (r.restart34.resting && r.restart34.restStartedAt) {
    const t = r.restart34;
    reasons.push({
      code: "RESTING",
      severity: "info",
      at: t.restStartedAt ?? void 0,
      minutes: t.restElapsedMin,
      text: `Currently ${STATUS_LABEL[r.currentStatus ?? "off_duty"]}; resting since ${at(t.restStartedAt)} (${dur(t.restElapsedMin)}).${t.tenHourRemainingMin > 0 ? ` 10-hour reset at ${at(t.tenHourResetAt)}.` : ""}${t.restart34RemainingMin !== null && t.restart34RemainingMin > 0 ? ` 34-hour restart at ${at(t.restart34At)}.` : ""}`
    });
    if (t.tenHourRemainingMin === 0) {
      reasons.push({
        code: "RESET_COMPLETE",
        severity: "info",
        cfr: CFR.RESET_10,
        text: "10 consecutive hours of rest completed: the 11-hour, 14-hour and break clocks are reset."
      });
    }
    if (t.restart34RemainingMin === 0) {
      reasons.push({
        code: "RESTART_COMPLETE",
        severity: "info",
        cfr: CFR.RESTART_34,
        text: "34 consecutive hours of rest completed: cycle hours are reset to zero."
      });
    }
  }
  const split = r.shift.splitSleeper;
  if (split.state === "paired" && split.firstPeriod && split.secondPeriod) {
    reasons.push({
      code: "SPLIT_PAIRED",
      severity: "info",
      cfr: CFR.SPLIT_SLEEPER,
      minutes: r.shift.excludedMin,
      text: `Split sleeper pair: ${dur(split.firstPeriod.durationMin)} (from ${at(split.firstPeriod.startedAt)}) and ${dur(split.secondPeriod.durationMin)} (from ${at(split.secondPeriod.startedAt)}). Limits are recalculated from ${at(split.firstPeriod.endedAt)}; ${dur(r.shift.excludedMin)} is excluded from the 14-hour window.`
    });
  } else if (split.state === "first_qualified" && split.firstPeriod && split.pendingRequirement) {
    const req = split.pendingRequirement;
    const options = [
      req.anyRestMin !== null ? `${dur(req.anyRestMin)} off duty or in the sleeper berth` : null,
      `${dur(req.sleeperMin)} consecutive in the sleeper berth`
    ].filter(Boolean);
    reasons.push({
      code: "SPLIT_PENDING",
      severity: "info",
      cfr: CFR.SPLIT_SLEEPER,
      text: `The ${dur(split.firstPeriod.durationMin)} rest from ${at(split.firstPeriod.startedAt)} can pair with a later rest of ${options.join(" or ")}. Until then the clocks do not exclude it (conservative).`
    });
  }
  if (r.shift.adverseDrivingApplied) {
    reasons.push({
      code: "ADVERSE_APPLIED",
      severity: "warning",
      cfr: CFR.ADVERSE,
      text: "Adverse driving conditions were flagged this shift: the driving limit and window are extended by 2 hours. Safety must review this use."
    });
  }
  if (r.warnings.some((w) => w.code === "ADVERSE_FLAG_IGNORED")) {
    reasons.push({
      code: "ADVERSE_IGNORED",
      severity: "info",
      cfr: CFR.ADVERSE,
      text: "Adverse-driving flags were ignored because the exception is disabled in company settings."
    });
  }
  for (const v of r.violations) {
    reasons.push({
      code: "VIOLATION",
      severity: "critical",
      cfr: v.cfr,
      at: v.startedAt,
      minutes: v.overByMin,
      text: `${VIOLATION_LABEL[v.rule]}: drove ${dur(v.overByMin)} past the limit between ${at(v.startedAt)} and ${at(v.endedAt)}${v.ongoing ? " (still driving)" : ""}${v.provisional ? "; provisional \u2014 a pending split-sleeper period could still cancel it" : ""}.`
    });
  }
  const next = r.cycle.projection[0];
  if (next && !noData) {
    reasons.push({
      code: "CYCLE_REGAIN",
      severity: "info",
      at: next.dayStartsAt,
      minutes: next.hoursRegainedAtDayStartMin,
      text: `Projection: at ${at(next.dayStartsAt)} ${dur(next.hoursRegainedAtDayStartMin)} returns to the ${cycleName} cycle, leaving ${dur(next.availableAtDayStartMin)} available if no more on-duty time is logged.`
    });
  }
  for (const d of r.dataQuality) {
    if (d.severity === "info") continue;
    reasons.push({ code: "DATA_QUALITY", severity: "warning", text: d.message });
  }
  for (const n of r.notApplied) {
    reasons.push({
      code: "NOT_APPLIED",
      severity: "info",
      text: `The ${n.replace(/_/g, " ")} exception is enabled in settings but not implemented; calculations do not apply it.`
    });
  }
  reasons.push({ code: "DISCLAIMER", severity: "info", cfr: CFR.ELD, text: HOS_DISCLAIMER });
  let headline;
  if (noData) headline = "No duty data: clocks assume a full rest.";
  else if (!r.canDrive) {
    headline = `Out of hours (${r.blockers.map((b) => CLOCK_LABEL[b]).join(", ")}).${r.timestamps.earliestDriveAt ? ` Earliest drive ${at(r.timestamps.earliestDriveAt)}.` : ""}`;
  } else {
    headline = `Can drive ${dur(r.clocks.availableBeforeBreakMin)} (limited by the ${CLOCK_LABEL[r.limitingFactor ?? "drive"]}).`;
  }
  if (r.alertLevel === "violation") {
    const rules = [...new Set(r.violations.map((v) => VIOLATION_LABEL[v.rule]))];
    headline = `Violation on record: ${rules.join(", ")}. ${headline}`;
  }
  return { headline, reasons };
}

// src/domain/hos/hash.ts
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== void 0) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}
function canonicalHosInput(input) {
  const { events } = cleanEvents(input.events ?? []);
  return JSON.stringify(
    sortKeys({
      v: HOS_RULESET_VERSION,
      tz: input.timezone,
      config: input.config,
      events: events.map((e) => [e.id, e.status, e.startedAt, e.special, e.adverse])
    })
  );
}
function cyrb53(str, seed) {
  let h1 = 3735928559 ^ seed;
  let h2 = 1103547991 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507);
  h1 ^= Math.imul(h2 ^ h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507);
  h2 ^= Math.imul(h1 ^ h1 >>> 13, 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
function hashHosInput(input) {
  const canonical = canonicalHosInput(input);
  const a = cyrb53(canonical, 1).toString(16).padStart(14, "0");
  const b = cyrb53(canonical, 2).toString(16).padStart(14, "0");
  return `hos1-${a}${b}`;
}

// src/domain/hos/projection.ts
function cycleProjection(ctx, options) {
  const { tl, cal } = ctx;
  const now = tl.now;
  const today = cal.dayOf(now);
  const restart = lastRestartEndAt(tl, now) ?? Number.NEGATIVE_INFINITY;
  const restartAt = options.restStart + tl.limits.restartMin * MS_PER_MIN;
  const rows = [];
  for (let k = 1; k <= ctx.windowDays; k++) {
    const date = addDays(today, k);
    const dayStartMs = cal.dayStart(date);
    const ws = cal.dayStart(addDays(date, -(ctx.windowDays - 1)));
    const leavingStart = cal.dayStart(addDays(date, -ctx.windowDays));
    const usedMs = timeIn(tl, Math.max(ws, restart), now, "on_duty");
    const regainedMs = timeIn(tl, Math.max(leavingStart, restart), Math.min(ws, now), "on_duty");
    const available = Math.max(0, ctx.limitMs - ceilMin(usedMs) * MS_PER_MIN);
    const restartDone = options.restartEnabled && restartAt <= dayStartMs;
    rows.push({
      kind: "projected",
      assumes: "no_further_on_duty",
      date,
      dayStartsAt: toIso(dayStartMs),
      hoursRegainedAtDayStartMin: ceilMin(regainedMs),
      availableAtDayStartMin: floorMin(available),
      availableWithRestartMin: restartDone ? floorMin(ctx.limitMs) : floorMin(available),
      restartCompleteByDayStart: restartDone
    });
  }
  return rows;
}
function firstCycleAvailableAt(rows) {
  const row = rows.find((r) => r.availableAtDayStartMin > 0);
  return row ? Date.parse(row.dayStartsAt) : null;
}

// src/domain/hos/shift.ts
function shiftAt(tl, t, adverseEnabled) {
  const L = tl.limits;
  let shift = null;
  for (const s of tl.shifts) {
    if (s.start <= t) shift = s;
    else break;
  }
  if (!shift) {
    return {
      shift: null,
      start: null,
      anchor: null,
      excludedMs: 0,
      elapsedMs: 0,
      drivenMs: 0,
      latestPair: null,
      pending: null,
      adverse: false,
      driveLimitMs: L.driveMin * MS_PER_MIN,
      windowLimitMs: L.windowMin * MS_PER_MIN
    };
  }
  const cands = shift.candidates.filter((c) => c.start < t);
  let latestPair = null;
  for (const p of shift.pairs) {
    if (p && p.secondIdx < cands.length && p.second.end <= t) latestPair = p;
  }
  const anchor = latestPair ? latestPair.first.end : shift.start;
  let excludedMs = 0;
  cands.forEach((_, j) => {
    let iv = null;
    if (latestPair && j === latestPair.secondIdx) iv = latestPair.second;
    else if (shift.pairs[j]) iv = shift.pairs[j].first;
    if (iv && iv.start >= anchor && iv.end <= t) excludedMs += iv.end - iv.start;
  });
  const last = cands[cands.length - 1];
  const pending = last && !(latestPair && latestPair.secondIdx === cands.length - 1) ? last : null;
  const shiftStart = shift.start;
  const adverse = adverseEnabled && tl.segments.some((s) => s.adverse && s.status === "driving" && s.start >= shiftStart && s.start <= t);
  const ext = adverse ? L.adverseExtensionMin * MS_PER_MIN : 0;
  return {
    shift,
    start: shift.start,
    anchor,
    excludedMs,
    elapsedMs: Math.max(0, t - anchor - excludedMs),
    drivenMs: timeIn(tl, anchor, t, "driving"),
    latestPair,
    pending,
    adverse,
    driveLimitMs: L.driveMin * MS_PER_MIN + ext,
    windowLimitMs: L.windowMin * MS_PER_MIN + ext
  };
}
function breakAt(tl, t) {
  const breakMs = tl.limits.breakMin * MS_PER_MIN;
  let origin = tl.firstStart ?? t;
  for (const run of tl.nonDrivingRuns) {
    if (run.start >= t) break;
    const end = Math.min(run.end, t);
    if (run.leading || end - run.start >= breakMs) origin = end;
  }
  return { counterMs: timeIn(tl, origin, t, "driving"), origin };
}

// src/domain/hos/violations.ts
function violationIntervals(tl, cycle, adverseEnabled) {
  const raw = [];
  const cycleRule = CYCLE_RULES[cycle.rule].violation;
  const breakAfterMs = tl.limits.breakAfterDrivingMin * MS_PER_MIN;
  const push = (rule, group, from, s, e, ids) => {
    const start = Math.max(from, s);
    if (start < e) raw.push({ rule, group, start, end: e, eventIds: ids });
  };
  for (const seg of tl.segments) {
    if (seg.status !== "driving" || seg.end <= seg.start) continue;
    const s = seg.start;
    const e = seg.end;
    const st = shiftAt(tl, s, adverseEnabled);
    const shiftKey = `shift:${st.start}`;
    const anchor = st.anchor;
    push("DRIVE_11", shiftKey, s + (st.driveLimitMs - st.drivenMs), s, e, seg.eventIds);
    push("WINDOW_14", shiftKey, anchor + st.excludedMs + st.windowLimitMs, s, e, seg.eventIds);
    const br = breakAt(tl, s);
    push("BREAK_30", `break:${br.origin}`, s + (breakAfterMs - br.counterMs), s, e, seg.eventIds);
    let a = s;
    while (a < e) {
      const b = Math.min(e, cycle.cal.dayStart(addDays(cycle.cal.dayOf(a), 1)));
      const used = cycleUsedAt(cycle, a);
      push(cycleRule, shiftKey, a + (cycle.limitMs - used), a, b, seg.eventIds);
      a = b;
    }
  }
  return raw;
}
function replayViolations(tl, cycle, options) {
  const raw = violationIntervals(tl, cycle, options.adverseEnabled);
  const merged = /* @__PURE__ */ new Map();
  for (const r of raw) {
    const key = `${r.rule}|${r.group}`;
    const m = merged.get(key);
    if (!m) {
      merged.set(key, { ...r, eventIds: [...r.eventIds], totalMs: r.end - r.start });
    } else {
      m.end = Math.max(m.end, r.end);
      m.totalMs += r.end - r.start;
      for (const id of r.eventIds) if (!m.eventIds.includes(id)) m.eventIds.push(id);
    }
  }
  const lookbackStart = tl.now - VIOLATION_LOOKBACK_MIN * MS_PER_MIN;
  const lastSeg = tl.segments[tl.segments.length - 1];
  const drivingNow = lastSeg?.status === "driving";
  const out = [];
  for (const m of merged.values()) {
    if (m.end <= lookbackStart) continue;
    const overByMin = ceilMin(m.totalMs);
    out.push({
      rule: m.rule,
      dbRule: VIOLATION_RULE_DB[m.rule],
      cfr: VIOLATION_CFR[m.rule],
      severity: severityFor(overByMin),
      startedAt: toIso(m.start),
      endedAt: toIso(m.end),
      overByMin,
      eventIds: m.eventIds,
      ongoing: drivingNow && m.end === tl.now,
      provisional: m.rule === "WINDOW_14" && options.pendingSplitEnd !== null && options.currentShiftStart !== null && m.start >= options.pendingSplitEnd && m.start >= options.currentShiftStart
    });
  }
  const order = ["DRIVE_11", "WINDOW_14", "BREAK_30", "CYCLE_60_7", "CYCLE_70_8"];
  out.sort(
    (x, y) => x.startedAt !== y.startedAt ? x.startedAt < y.startedAt ? -1 : 1 : order.indexOf(x.rule) - order.indexOf(y.rule)
  );
  return out;
}

// src/domain/hos/compute.ts
var CLOCK_ORDER = ["drive", "shift", "break", "cycle"];
function resolveConfig(config) {
  const c = { ...DEFAULT_HOS_CONFIG, ...config ?? {} };
  const cycle = c.cycle in CYCLE_RULES ? c.cycle : "us_70_8";
  return {
    ...c,
    cycle,
    warnThresholdsMin: { ...DEFAULT_HOS_CONFIG.warnThresholdsMin, ...c.warnThresholdsMin ?? {} }
  };
}
function toPeriod(iv, now, resting) {
  return {
    startedAt: toIso(iv.start),
    endedAt: toIso(iv.end),
    durationMin: floorMin(iv.end - iv.start),
    ongoing: resting && iv.end === now
  };
}
function computeHos(input) {
  const now = input.now;
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new RangeError("computeHos: `now` must be a finite epoch-millisecond number");
  }
  const dataQuality = [];
  const config = resolveConfig(input.config);
  let timezone = input.timezone;
  if (!isValidTimeZone(timezone)) {
    dataQuality.push({
      code: "invalid_timezone",
      severity: "error",
      message: `Unknown timezone "${String(timezone)}"; UTC was used for day boundaries.`,
      eventIds: []
    });
    timezone = "UTC";
  }
  let dayStartMinutes = parseDayStart(config.dayStartLocalTime);
  if (dayStartMinutes === null) {
    dataQuality.push({
      code: "invalid_day_start",
      severity: "error",
      message: `Invalid day start "${String(config.dayStartLocalTime)}"; midnight was used.`,
      eventIds: []
    });
    dayStartMinutes = 0;
  }
  const override = config.limitsOverride;
  const hasOverride = !!override && Object.keys(override).length > 0;
  const limits = { ...US_PROPERTY_LIMITS, ...override ?? {} };
  const rulesetVersion = hasOverride ? `${HOS_RULESET_VERSION}+custom` : HOS_RULESET_VERSION;
  const M = (min) => min * MS_PER_MIN;
  const log = normalizeEvents(input.events ?? [], now);
  dataQuality.push(...log.issues);
  const tl = buildTimeline(log.segments, now, limits, {
    splitSleeperEnabled: config.splitSleeperEnabled,
    restart34Enabled: config.restart34Enabled
  });
  const cal = makeCalendar(timezone, dayStartMinutes);
  const cyc = cycleContext(tl, cal, config.cycle);
  const hasData = log.segments.length > 0;
  const lastSeg = log.segments[log.segments.length - 1];
  const resting = !!lastSeg && isRest(lastSeg.status);
  const currentRest = resting ? tl.restBlocks[tl.restBlocks.length - 1] : null;
  const restStart = currentRest ? currentRest.start : now;
  const restElapsedMs = now - restStart;
  const st = shiftAt(tl, now, config.adverseDrivingEnabled);
  const shiftStarted = hasData && !(currentRest && currentRest.isReset);
  const br = breakAt(tl, now);
  const breakAfterMs = M(limits.breakAfterDrivingMin);
  const cycleUsedMs = cycleUsedAt(cyc, now);
  const restartEnd = lastRestartEndAt(tl, now);
  const driveRemainingMs = st.driveLimitMs - st.drivenMs;
  const shiftRemainingMs = st.windowLimitMs - st.elapsedMs;
  const breakRemainingMs = breakAfterMs - br.counterMs;
  const clocksMin = {
    drive: floorMin(driveRemainingMs),
    shift: floorMin(shiftRemainingMs),
    break: floorMin(breakRemainingMs),
    cycle: Math.max(0, floorMin(cyc.limitMs) - ceilMin(cycleUsedMs))
  };
  const availableDrivingNowMin = Math.min(clocksMin.drive, clocksMin.shift, clocksMin.cycle);
  const availableBeforeBreakMin = Math.min(availableDrivingNowMin, clocksMin.break);
  const canDrive = availableBeforeBreakMin > 0;
  const limitingFactor = CLOCK_ORDER.reduce((best, c) => clocksMin[c] < clocksMin[best] ? c : best, CLOCK_ORDER[0]);
  const blockers = CLOCK_ORDER.filter((c) => clocksMin[c] === 0);
  const tenHourResetAt = hasData ? restStart + M(limits.resetMin) : null;
  const restart34At = hasData && config.restart34Enabled ? restStart + M(limits.restartMin) : null;
  const shiftEndsAt = shiftStarted ? st.anchor + st.excludedMs + st.windowLimitMs : null;
  const breakRequiredAt = now + Math.max(0, breakRemainingMs);
  const exhaustedAt = cycleExhaustedAt(cyc);
  const projection = cycleProjection(cyc, { restartEnabled: config.restart34Enabled, restStart });
  let earliestDriveAt = null;
  if (!canDrive) {
    const candidates = [];
    if (clocksMin.drive === 0 || clocksMin.shift === 0) candidates.push(tenHourResetAt ?? now);
    if (clocksMin.break === 0) {
      const lastRun = tl.nonDrivingRuns[tl.nonDrivingRuns.length - 1];
      const breakStart = lastSeg && lastSeg.status !== "driving" && lastRun ? lastRun.start : now;
      candidates.push(breakStart + M(limits.breakMin));
    }
    if (clocksMin.cycle === 0) {
      const options = [firstCycleAvailableAt(projection), restart34At].filter((x) => x !== null);
      candidates.push(Math.min(...options));
    }
    earliestDriveAt = Math.max(now, ...candidates);
  }
  let nextReset = null;
  if (hasData && tenHourResetAt !== null) {
    if (restElapsedMs < M(limits.resetMin)) nextReset = { kind: "10h_reset", at: toIso(tenHourResetAt) };
    else if (restart34At !== null && restElapsedMs < M(limits.restartMin)) nextReset = { kind: "34h_restart", at: toIso(restart34At) };
  }
  const until = (t) => t === null ? null : floorMin(t - now);
  const lastPair = st.latestPair ? { firstPeriod: toPeriod(st.latestPair.first, now, resting), secondPeriod: toPeriod(st.latestPair.second, now, resting) } : null;
  let splitSleeper;
  if (st.pending) {
    const p = st.pending;
    const blockMin = floorMin(p.durationMs);
    const sbMin = p.sbRun ? floorMin(p.sbRun.end - p.sbRun.start) : 0;
    splitSleeper = {
      state: "first_qualified",
      firstPeriod: toPeriod(p, now, resting),
      secondPeriod: null,
      lastPair,
      pendingRequirement: {
        anyRestMin: sbMin >= limits.splitLongSleeperMin ? Math.max(limits.splitShortMin, limits.splitTotalMin - sbMin) : null,
        sleeperMin: Math.max(limits.splitLongSleeperMin, limits.splitTotalMin - blockMin)
      }
    };
  } else if (lastPair) {
    splitSleeper = { state: "paired", ...lastPair, lastPair, pendingRequirement: null };
  } else {
    splitSleeper = { state: "none", firstPeriod: null, secondPeriod: null, lastPair: null, pendingRequirement: null };
  }
  const violations = replayViolations(tl, cyc, {
    adverseEnabled: config.adverseDrivingEnabled,
    pendingSplitEnd: st.pending ? st.pending.end : null,
    currentShiftStart: shiftStarted ? st.start : null
  });
  const historyShort = !hasData || tl.firstStart > now - M(REQUIRED_HISTORY_MIN);
  if (historyShort) {
    dataQuality.push({
      code: "unknown_initial_status",
      severity: "info",
      message: hasData ? `Status before the first event (${toIso(tl.firstStart)}) is unknown and was treated as off duty.` : "No duty events: status is unknown and was treated as off duty.",
      eventIds: []
    });
    if (restartEnd === null) {
      dataQuality.push({
        code: "insufficient_history",
        severity: "warning",
        message: `Less than ${REQUIRED_HISTORY_MIN / 60 / 24} days of history and no 34-hour restart on record: cycle hours are unverified.`,
        eventIds: []
      });
    }
  }
  const insufficientHistory = dataQuality.some((d) => d.code === "insufficient_history");
  const warnings = [];
  const thresholdCodes = { drive: "DRIVE_LOW", shift: "SHIFT_LOW", break: "BREAK_LOW", cycle: "CYCLE_LOW" };
  const clockNames = { drive: "Driving", shift: "14-hour window", break: "Time until a 30-minute break", cycle: "Cycle" };
  for (const c of CLOCK_ORDER) {
    const thr = config.warnThresholdsMin[c];
    if (clocksMin[c] > 0 && clocksMin[c] <= thr) {
      warnings.push({
        code: thresholdCodes[c],
        kind: "threshold",
        clock: c,
        remainingMin: clocksMin[c],
        thresholdMin: thr,
        message: `${clockNames[c]}: ${clocksMin[c]} min remaining (threshold ${thr} min).`
      });
    }
  }
  const lookbackStart = now - M(VIOLATION_LOOKBACK_MIN);
  const recent = log.segments.filter((s) => s.end > lookbackStart);
  if (st.adverse) {
    warnings.push({
      code: "ADVERSE_DRIVING_APPLIED",
      kind: "review",
      message: "Adverse driving conditions extended the 11- and 14-hour limits by 2 hours this shift. Safety must review."
    });
  }
  if (!config.adverseDrivingEnabled && recent.some((s) => s.adverse)) {
    warnings.push({
      code: "ADVERSE_FLAG_IGNORED",
      kind: "review",
      message: "Driving events are flagged as adverse conditions, but the adverse-driving exception is disabled; the flag was ignored."
    });
  }
  if (splitSleeper.state === "first_qualified") {
    warnings.push({
      code: "SPLIT_SLEEPER_PENDING",
      kind: "info",
      message: "A rest period could become the first half of a split-sleeper pair; clocks stay conservative until it is paired."
    });
  }
  if (recent.some((s) => s.special === "personal_conveyance")) {
    warnings.push({ code: "PERSONAL_CONVEYANCE_USED", kind: "review", message: "Personal conveyance was used in the last 8 days (counted as off duty). Safety review item." });
  }
  if (recent.some((s) => s.special === "yard_move")) {
    warnings.push({ code: "YARD_MOVE_USED", kind: "review", message: "Yard moves were recorded in the last 8 days (counted as on duty not driving). Safety review item." });
  }
  if (insufficientHistory) {
    warnings.push({ code: "CYCLE_UNVERIFIED", kind: "data", message: "Cycle hours are unverified: not enough history before the first event." });
  }
  const cycleWindowStart = windowStartAt(cyc, now);
  const relevantFrom = Math.min(cycleWindowStart, shiftStarted ? st.start : Number.POSITIVE_INFINITY);
  const alertLevel = violations.some((v) => Date.parse(v.endedAt) > relevantFrom) ? "violation" : !canDrive ? "out_of_hours" : warnings.some((w) => w.kind === "threshold") ? "warning" : "ok";
  const notApplied = [];
  if (config.shortHaulEnabled) notApplied.push(NOT_APPLIED.SHORT_HAUL);
  if (config.bigDay16hEnabled) notApplied.push(NOT_APPLIED.BIG_DAY);
  const lastCompletedRestart = restartEnd === null ? null : currentRest && currentRest.isRestart ? currentRest.start + M(limits.restartMin) : restartEnd;
  const base = {
    rulesetVersion,
    inputHash: hashHosInput({ events: input.events ?? [], timezone: input.timezone, config: input.config }),
    asOf: toIso(now),
    timezone,
    currentStatus: lastSeg ? lastSeg.status : null,
    currentStatusSince: lastSeg ? toIso(lastSeg.start) : null,
    currentSpecialCategory: lastSeg ? lastSeg.special : null,
    canDrive,
    limitingFactor: hasData ? limitingFactor : null,
    alertLevel,
    clocks: {
      driveRemainingMin: clocksMin.drive,
      shiftRemainingMin: clocksMin.shift,
      breakRemainingMin: clocksMin.break,
      cycleRemainingMin: clocksMin.cycle,
      availableDrivingNowMin,
      availableBeforeBreakMin
    },
    timestamps: {
      shiftStartedAt: shiftStarted ? toIso(st.start) : null,
      shiftEndsAt: shiftEndsAt === null ? null : toIso(shiftEndsAt),
      breakRequiredAt: toIso(breakRequiredAt),
      cycleExhaustedAt: toIso(exhaustedAt),
      tenHourResetAt: tenHourResetAt === null ? null : toIso(tenHourResetAt),
      restart34At: restart34At === null ? null : toIso(restart34At),
      earliestDriveAt: earliestDriveAt === null ? null : toIso(earliestDriveAt)
    },
    untilMin: {
      breakRequired: until(breakRequiredAt),
      shiftEnds: until(shiftEndsAt),
      cycleExhausted: until(exhaustedAt),
      tenHourReset: until(tenHourResetAt),
      restart34: until(restart34At),
      earliestDrive: until(earliestDriveAt)
    },
    nextReset,
    blockers,
    shift: {
      anchorAt: shiftStarted ? toIso(st.anchor) : null,
      startedAt: shiftStarted ? toIso(st.start) : null,
      drivenMin: ceilMin(st.drivenMs),
      elapsedMin: ceilMin(st.elapsedMs),
      excludedMin: floorMin(st.excludedMs),
      adverseDrivingApplied: st.adverse,
      driveLimitMin: st.driveLimitMs / MS_PER_MIN,
      windowLimitMin: st.windowLimitMs / MS_PER_MIN,
      splitSleeper
    },
    cycle: {
      rule: config.cycle,
      limitMin: CYCLE_RULES[config.cycle].limitMin,
      windowDays: cyc.windowDays,
      usedMin: ceilMin(cycleUsedMs),
      remainingMin: clocksMin.cycle,
      windowStart: toIso(cycleWindowStart),
      lastRestartEndedAt: lastCompletedRestart === null ? null : toIso(lastCompletedRestart),
      recap: dailyRecap(cyc),
      projection
    },
    restart34: {
      enabled: config.restart34Enabled,
      resting,
      restStartedAt: resting ? toIso(restStart) : null,
      restElapsedMin: resting ? floorMin(restElapsedMs) : 0,
      tenHourRemainingMin: resting ? floorMin(M(limits.resetMin) - restElapsedMs) : limits.resetMin,
      restart34RemainingMin: config.restart34Enabled ? resting ? floorMin(M(limits.restartMin) - restElapsedMs) : limits.restartMin : null,
      tenHourResetAt: tenHourResetAt === null ? null : toIso(tenHourResetAt),
      restart34At: restart34At === null ? null : toIso(restart34At),
      lastCompletedAt: lastCompletedRestart === null ? null : toIso(lastCompletedRestart)
    },
    violations,
    warnings,
    dataQuality,
    assumptions: ASSUMPTIONS,
    notApplied
  };
  return { ...base, explain: explainHos(base) };
}

// src/domain/hos/adapters.ts
function dutyEventFromRow(row) {
  if (!row.status) return null;
  return {
    id: row.id,
    status: row.status,
    startedAt: Date.parse(row.started_at),
    specialCategory: row.special_category ?? "none",
    adverseDriving: row.adverse_driving === true
  };
}
function dutyEventsFromRows(rows) {
  return rows.map(dutyEventFromRow).filter((e) => e !== null);
}
function hosConfigFromSettings(row) {
  if (!row) return { ...DEFAULT_HOS_CONFIG, warnThresholdsMin: { ...DEFAULT_HOS_CONFIG.warnThresholdsMin } };
  return {
    cycle: row.hos_cycle_rule,
    // Postgres `time` comes back as 'HH:mm:ss'.
    dayStartLocalTime: (row.hos_day_start_time ?? "00:00").slice(0, 5),
    splitSleeperEnabled: row.hos_split_sleeper_enabled,
    restart34Enabled: row.hos_restart_34_enabled,
    adverseDrivingEnabled: row.hos_adverse_driving_enabled,
    shortHaulEnabled: row.hos_short_haul_enabled,
    bigDay16hEnabled: row.hos_big_day_16h_enabled,
    warnThresholdsMin: {
      drive: row.hos_warn_drive_min,
      shift: row.hos_warn_shift_min,
      break: row.hos_warn_break_min,
      cycle: row.hos_warn_cycle_min
    }
  };
}
export {
  ASSUMPTIONS,
  CFR,
  CYCLE_RULES,
  DEFAULT_HOS_CONFIG,
  HOS_DISCLAIMER,
  HOS_RULESET_VERSION,
  NOT_APPLIED,
  SEVERITY_BANDS,
  US_PROPERTY_LIMITS,
  VIOLATION_CFR,
  VIOLATION_LABEL,
  VIOLATION_LOOKBACK_MIN,
  VIOLATION_RULE_DB,
  canonicalHosInput,
  computeHos,
  dutyEventFromRow,
  dutyEventsFromRows,
  explainHos,
  hashHosInput,
  hosConfigFromSettings,
  severityFor
};
