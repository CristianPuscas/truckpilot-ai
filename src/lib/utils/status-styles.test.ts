import { describe, expect, it } from "vitest";

import { getStatusHex, getStatusStyle, STATUS_STYLES, TONE_CLASSES, type StatusStyle } from "./status-styles";

describe("status styles", () => {
  it("maps duty statuses per §6.3 (and timeline hexes match)", () => {
    expect(getStatusStyle("duty", "driving")).toMatchObject({ short: "D", tone: "green" });
    expect(getStatusStyle("duty", "sleeper_berth")).toMatchObject({ short: "SB", tone: "indigo" });
    expect(getStatusStyle("duty", "on_duty_not_driving")).toMatchObject({ short: "ON", tone: "amber" });
    expect(getStatusStyle("duty", "off_duty")).toMatchObject({ short: "OFF", tone: "slate" });
    expect(getStatusHex("duty", "off_duty")).toBe("#64748b");
    expect(getStatusHex("duty", "sleeper_berth")).toBe("#4f46e5");
    expect(getStatusHex("duty", "driving")).toBe("#16a34a");
    expect(getStatusHex("duty", "on_duty_not_driving")).toBe("#d97706");
  });

  it("falls back to a neutral humanized style for unknown values", () => {
    expect(getStatusStyle("load", "teleported")).toEqual({ label: "Teleported", tone: "zinc" });
  });

  it("every tone used has classes", () => {
    for (const domain of Object.values(STATUS_STYLES) as Array<Record<string, StatusStyle>>) {
      for (const style of Object.values(domain)) {
        expect(TONE_CLASSES[style.tone]).toBeDefined();
      }
    }
  });
});
