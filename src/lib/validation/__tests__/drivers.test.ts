import { describe, expect, it } from "vitest";

import { assignEquipmentSchema, endAssignmentSchema } from "../assignments";
import {
  cdlNumberSchema,
  cdlStateSchema,
  createDriverSchema,
  deactivateDriverSchema,
  driverCodeSchema,
  optionalDate,
  optionalEmailSchema,
  requiredDate,
  updateDriverSchema,
  type DriverFormInput,
} from "../drivers";
import { optionalPhoneSchema, timeZoneSchema } from "../common";

const ID = "3f2a4b6c-1d2e-4f50-8a9b-0c1d2e3f4a5b";
const ID2 = "4f2a4b6c-1d2e-4f50-8a9b-0c1d2e3f4a5b";

const valid: DriverFormInput = {
  fullName: "  Maria Lopez ",
  driverCode: "drv-1042",
  phone: "+1 (312) 555-0100",
  email: "Maria.Lopez@Example.com",
  cdlNumber: "d123 4567 8901",
  cdlState: "il",
  cdlClass: "A",
  cdlExpiresOn: "2028-05-31",
  medicalCardExpiresOn: "",
  homeState: "in",
  timezone: "America/Chicago",
  employmentStatus: "active",
  hireDate: "2024-02-01",
  terminationDate: "",
  dispatcherId: "",
  notes: "  ",
};

function errorsOf(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  return Object.fromEntries((result.error?.issues ?? []).map((i) => [i.path.join("."), i.message]));
}

describe("driverCodeSchema", () => {
  it("upper-cases and accepts letters, digits and hyphens", () => {
    expect(driverCodeSchema.parse(" drv-1042 ")).toBe("DRV-1042");
    expect(driverCodeSchema.parse("A1")).toBe("A1");
  });
  it("rejects bad codes", () => {
    for (const bad of ["", "A", "DRV 1", "DRV_1", "X".repeat(21), "DRV#1"]) {
      expect(driverCodeSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("cdlNumberSchema", () => {
  it("strips spaces and hyphens and upper-cases", () => {
    expect(cdlNumberSchema.parse("d123 4567 8901")).toBe("D12345678901");
    expect(cdlNumberSchema.parse("ab-1234")).toBe("AB1234");
    expect(cdlNumberSchema.parse("QAVA-10001")).toBe(cdlNumberSchema.parse("qava10001"));
    expect(cdlNumberSchema.parse(" q-a va-1 0001 ")).toBe("QAVA10001");
  });
  it("counts length after normalisation", () => {
    expect(cdlNumberSchema.safeParse("1-2-3").success).toBe(false);
    expect(cdlNumberSchema.safeParse("12-34").success).toBe(true);
    expect(cdlNumberSchema.safeParse(`${"1".repeat(25)}-`).success).toBe(true);
  });
  it("enforces 4–25 letters or digits", () => {
    expect(cdlNumberSchema.safeParse("123").success).toBe(false);
    expect(cdlNumberSchema.safeParse("1".repeat(26)).success).toBe(false);
    expect(cdlNumberSchema.safeParse("12*45").success).toBe(false);
    expect(cdlNumberSchema.safeParse("").success).toBe(false);
    expect(cdlNumberSchema.safeParse("1".repeat(25)).success).toBe(true);
  });
});

describe("cdlStateSchema", () => {
  it("accepts US states, DC, PR and Canadian provinces (case-insensitive)", () => {
    expect(cdlStateSchema.parse("tx")).toBe("TX");
    expect(cdlStateSchema.parse(" DC ")).toBe("DC");
    expect(cdlStateSchema.parse("on")).toBe("ON");
  });
  it("rejects unknown codes", () => {
    for (const bad of ["", "XX", "T", "TEX", "1A"]) {
      expect(cdlStateSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("dates", () => {
  it("requiredDate checks presence, format, calendar validity and range", () => {
    const s = requiredDate("CDL expiration");
    expect(s.parse("2028-02-29")).toBe("2028-02-29");
    expect(s.safeParse("").success).toBe(false);
    expect(s.safeParse("2027-02-29").success).toBe(false);
    expect(s.safeParse("05/31/2028").success).toBe(false);
    expect(s.safeParse("2101-01-01").success).toBe(false);
    expect(s.safeParse("1900-01-01").success).toBe(false);
  });
  it("optionalDate maps empty to null", () => {
    const s = optionalDate("Hire date");
    expect(s.parse("")).toBeNull();
    expect(s.parse("2024-01-15")).toBe("2024-01-15");
    expect(s.safeParse("2024-13-01").success).toBe(false);
  });
});

describe("phone, email, timezone", () => {
  it("phone: optional, mirrors the DB check", () => {
    expect(optionalPhoneSchema.parse("")).toBeNull();
    expect(optionalPhoneSchema.parse("+1 312-555-0100")).toBe("+1 312-555-0100");
    expect(optionalPhoneSchema.safeParse("call me").success).toBe(false);
    expect(optionalPhoneSchema.safeParse("12345").success).toBe(false);
  });
  it("email: optional and lower-cased", () => {
    expect(optionalEmailSchema.parse("")).toBeNull();
    expect(optionalEmailSchema.parse(" A.B@Example.COM ")).toBe("a.b@example.com");
    expect(optionalEmailSchema.safeParse("not-an-email").success).toBe(false);
  });
  it("timezone: IANA names only", () => {
    expect(timeZoneSchema.parse("America/Denver")).toBe("America/Denver");
    expect(timeZoneSchema.safeParse("Central").success).toBe(false);
    expect(timeZoneSchema.safeParse("").success).toBe(false);
    expect(timeZoneSchema.safeParse("Mars/Olympus").success).toBe(false);
  });
});

describe("createDriverSchema", () => {
  it("normalizes a valid driver", () => {
    const out = createDriverSchema.parse(valid);
    expect(out).toMatchObject({
      fullName: "Maria Lopez",
      driverCode: "DRV-1042",
      email: "maria.lopez@example.com",
      cdlNumber: "D12345678901",
      cdlState: "IL",
      cdlClass: "A",
      medicalCardExpiresOn: null,
      homeState: "IN",
      terminationDate: null,
      dispatcherId: null,
      notes: null,
    });
  });

  it("requires a termination date for terminated drivers", () => {
    const r = createDriverSchema.safeParse({ ...valid, employmentStatus: "terminated" });
    expect(r.success).toBe(false);
    expect(errorsOf(r)).toHaveProperty("terminationDate");
  });

  it("rejects a termination before the hire date", () => {
    const r = createDriverSchema.safeParse({
      ...valid,
      employmentStatus: "inactive",
      hireDate: "2025-01-10",
      terminationDate: "2024-12-31",
    });
    expect(errorsOf(r).terminationDate).toMatch(/before the hire date/);
  });

  it("clears the termination date for active / on-leave drivers", () => {
    expect(createDriverSchema.parse({ ...valid, terminationDate: "2025-01-01" }).terminationDate).toBeNull();
    expect(
      createDriverSchema.parse({ ...valid, employmentStatus: "inactive", terminationDate: "2025-01-01" }).terminationDate,
    ).toBe("2025-01-01");
  });

  it("accepts a dispatcher id and an empty class", () => {
    const out = createDriverSchema.parse({ ...valid, dispatcherId: ID, cdlClass: "" });
    expect(out.dispatcherId).toBe(ID);
    expect(out.cdlClass).toBeNull();
  });

  it("reports every bad field", () => {
    const r = createDriverSchema.safeParse({
      ...valid,
      fullName: "",
      driverCode: "!",
      cdlState: "ZZ",
      cdlExpiresOn: "",
      timezone: "Nowhere",
      dispatcherId: "bogus",
      homeState: "QQ",
    });
    expect(Object.keys(errorsOf(r)).sort()).toEqual(
      ["cdlExpiresOn", "cdlState", "dispatcherId", "driverCode", "fullName", "homeState", "timezone"].sort(),
    );
  });

  it("update requires an id", () => {
    expect(updateDriverSchema.safeParse(valid).success).toBe(false);
    expect(updateDriverSchema.safeParse({ ...valid, id: ID }).success).toBe(true);
  });
});

describe("deactivateDriverSchema", () => {
  it("inactive needs no date; terminated does", () => {
    expect(deactivateDriverSchema.safeParse({ driverId: ID, status: "inactive", terminationDate: "", reason: "" }).success).toBe(true);
    const r = deactivateDriverSchema.safeParse({ driverId: ID, status: "terminated", terminationDate: "", reason: "" });
    expect(errorsOf(r)).toHaveProperty("terminationDate");
    expect(
      deactivateDriverSchema.safeParse({ driverId: ID, status: "terminated", terminationDate: "2026-12-21", reason: "Quit" }).success,
    ).toBe(true);
  });
  it("only allows inactive or terminated", () => {
    expect(deactivateDriverSchema.safeParse({ driverId: ID, status: "active", terminationDate: "", reason: "" }).success).toBe(false);
  });
});

describe("assignEquipmentSchema", () => {
  it("needs at least one of truck, trailer, co-driver", () => {
    const r = assignEquipmentSchema.safeParse({ driverId: ID, truckId: "", trailerId: "none", coDriverId: "", notes: "" });
    expect(errorsOf(r)).toHaveProperty("truckId");
  });
  it("maps empty/none to null", () => {
    expect(assignEquipmentSchema.parse({ driverId: ID, truckId: ID2, trailerId: "none", coDriverId: "", notes: "" })).toEqual({
      driverId: ID,
      truckId: ID2,
      trailerId: null,
      coDriverId: null,
      notes: null,
    });
  });
  it("rejects self as co-driver and bad ids", () => {
    expect(errorsOf(assignEquipmentSchema.safeParse({ driverId: ID, truckId: "", trailerId: "", coDriverId: ID, notes: "" }))).toHaveProperty(
      "coDriverId",
    );
    expect(assignEquipmentSchema.safeParse({ driverId: "x", truckId: ID2, trailerId: "", coDriverId: "", notes: "" }).success).toBe(false);
  });
  it("endAssignmentSchema validates the id", () => {
    expect(endAssignmentSchema.safeParse({ assignmentId: ID, notes: "" }).success).toBe(true);
    expect(endAssignmentSchema.safeParse({ assignmentId: "1", notes: "" }).success).toBe(false);
  });
});
