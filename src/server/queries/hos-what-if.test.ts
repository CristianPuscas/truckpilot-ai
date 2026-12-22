import { describe, expect, it } from "vitest";

import { DEFAULT_HOS_CONFIG, type DutyEventInput } from "@/domain/hos";

import { buildWhatIfEvents, localToEpoch, runWhatIf } from "./hos-what-if";

const TZ = "America/Chicago";
const H = 3_600_000;
// Mon 2026-12-14 12:00 CST
const NOW = Date.parse("2026-12-14T18:00:00Z");
const ev = (id: string, status: DutyEventInput["status"], iso: string): DutyEventInput => ({
  id,
  status,
  startedAt: Date.parse(iso),
});
const days = () => [];

describe("localToEpoch", () => {
  it("converts local wall time in the driver's timezone", () => {
    expect(new Date(localToEpoch("2026-12-15", "08:00", TZ)).toISOString()).toBe("2026-12-15T14:00:00.000Z");
    expect(new Date(localToEpoch("2026-07-15", "08:00", TZ)).toISOString()).toBe("2026-07-15T13:00:00.000Z");
  });
});

describe("buildWhatIfEvents", () => {
  const events = [
    ev("a", "off_duty", "2026-12-13T00:00:00Z"),
    ev("b", "on_duty_not_driving", "2026-12-14T14:00:00Z"),
    ev("c", "driving", "2026-12-14T15:00:00Z"),
  ];

  it("future block: off duty from now (driver is on duty), block, then off duty; evaluated at the block end", () => {
    const r = buildWhatIfEvents(
      { events, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG },
      { date: "2026-12-15", startTime: "08:00", hours: 10, status: "on_duty_not_driving" },
    );
    expect(r.evalAt).toBe(Date.parse("2026-12-16T00:00:00Z"));
    expect(r.baseline.map((e) => e.id)).toEqual(["a", "b", "c", "whatif-off-now"]);
    expect(r.projected.map((e) => [e.id, e.status])).toEqual([
      ["a", "off_duty"],
      ["b", "on_duty_not_driving"],
      ["c", "driving"],
      ["whatif-off-now", "off_duty"],
      ["whatif-start", "on_duty_not_driving"],
      ["whatif-end", "off_duty"],
    ]);
    // The input list is never mutated.
    expect(events).toHaveLength(3);
  });

  it("past block: replaces recorded events inside it and returns to the recorded status", () => {
    const r = buildWhatIfEvents(
      { events, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG },
      { date: "2026-12-14", startTime: "08:30", hours: 1, status: "driving" }, // 14:30–15:30Z
    );
    expect(r.evalAt).toBe(NOW);
    expect(r.projected.map((e) => [e.id, e.status, new Date(e.startedAt).toISOString()])).toEqual([
      ["a", "off_duty", "2026-12-13T00:00:00.000Z"],
      ["b", "on_duty_not_driving", "2026-12-14T14:00:00.000Z"],
      ["whatif-start", "driving", "2026-12-14T14:30:00.000Z"],
      ["whatif-end", "driving", "2026-12-14T15:30:00.000Z"],
    ]);
    expect(r.assumptions.join(" ")).toMatch(/replaced/);
  });
});

describe("runWhatIf", () => {
  // Eight days of 8 h on duty, then resting now.
  const log: DutyEventInput[] = [];
  for (let d = 0; d < 9; d++) {
    const day = Date.parse("2026-12-05T14:00:00Z") + d * 24 * H; // 08:00 CST
    log.push({ id: `on${d}`, status: "on_duty_not_driving", startedAt: day });
    log.push({ id: `off${d}`, status: "off_duty", startedAt: day + 8 * H });
  }

  it("more on-duty hours tomorrow lower the projected availability; nothing else changes", () => {
    const r = runWhatIf(
      { events: log, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG },
      { date: "2026-12-15", startTime: "08:00", hours: 10, status: "on_duty_not_driving" },
      days,
    );
    expect(r.projected.cycleUsedMin - r.baseline.cycleUsedMin).toBe(600);
    const b = r.baseline.projection[0]!;
    const p = r.projected.projection[0]!;
    expect(p.date).toBe(b.date);
    expect(b.availableAtDayStartMin - p.availableAtDayStartMin).toBe(600);
    expect(r.newViolations).toEqual([]);
    expect(r.block).toEqual({
      startsAt: "2026-12-15T14:00:00.000Z",
      endsAt: "2026-12-16T00:00:00.000Z",
      status: "on_duty_not_driving",
      hours: 10,
    });
  });

  it("reports violations the hypothetical block creates", () => {
    const r = runWhatIf(
      { events: log, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG },
      { date: "2026-12-15", startTime: "06:00", hours: 12, status: "driving" },
      days,
    );
    expect(r.newViolations.map((v) => v.rule)).toEqual(expect.arrayContaining(["DRIVE_11", "BREAK_30"]));
    expect(r.baseline.violations.length).toBeLessThan(r.projected.violations.length);
  });
});
