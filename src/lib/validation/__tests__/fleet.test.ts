import { describe, expect, it } from "vitest";

import {
  addDays,
  calendarDateInTimeZone,
  changeEquipmentStatusSchema,
  daysBetween,
  expiryState,
  isCalendarDate,
  maxModelYear,
  modelYearSchema,
  optionalDateSchema,
  plateSchema,
  plateStateSchema,
  sanitizeFleetSearch,
  trailerFormSchema,
  trailerValuesToRow,
  truckFormSchema,
  truckValuesToRow,
  unitNumberSchema,
  VIN_REGEX,
  vinSchema,
} from "../fleet";

const baseTruck = {
  unitNumber: "t-114",
  vin: "",
  make: "",
  model: "",
  modelYear: "",
  licensePlate: "",
  plateState: "",
  annualInspectionDueOn: "",
  registrationExpiresOn: "",
  notes: "",
  odometerMiles: "",
  eldDeviceSerial: "",
};

function firstMessage(result: { success: boolean; error?: { issues: Array<{ message: string }> } }): string | undefined {
  return result.success ? undefined : result.error?.issues[0]?.message;
}

describe("VIN", () => {
  it("accepts a valid 17-character VIN and normalises case, spaces and dashes", () => {
    expect(vinSchema.parse("1fuj gld r 9-clbp 8834")).toBe("1FUJGLDR9CLBP8834");
    expect(vinSchema.parse("1XKYD49X0LJ123456")).toBe("1XKYD49X0LJ123456");
  });

  it("treats blank as null", () => {
    expect(vinSchema.parse("")).toBeNull();
    expect(vinSchema.parse("   ")).toBeNull();
    expect(vinSchema.parse(null)).toBeNull();
    expect(vinSchema.parse(undefined)).toBeNull();
  });

  it("rejects wrong length", () => {
    expect(firstMessage(vinSchema.safeParse("1FUJGLDR9CLBP883"))).toMatch(/exactly 17/);
    expect(firstMessage(vinSchema.safeParse("1FUJGLDR9CLBP88345"))).toMatch(/exactly 17/);
  });

  it.each(["I", "O", "Q"])("rejects the letter %s (DB CHECK excludes it)", (letter) => {
    const vin = `1FUJGLDR9CLBP883${letter}`;
    expect(firstMessage(vinSchema.safeParse(vin))).toMatch(/I, O or Q/);
    expect(VIN_REGEX.test(vin)).toBe(false);
  });

  it("rejects symbols", () => {
    expect(firstMessage(vinSchema.safeParse("1FUJGLDR9CLBP88_4"))).toMatch(/digits and capital letters/);
  });

  it("every accepted VIN matches the DB CHECK regex", () => {
    for (const v of ["1DEMTRK0000000001", "3akjhhdr5jsjx1234", "JHMCM56557C404453"]) {
      const parsed = vinSchema.parse(v);
      expect(parsed && VIN_REGEX.test(parsed)).toBe(true);
    }
  });
});

describe("license plate and state", () => {
  it("upper-cases plates and collapses whitespace", () => {
    expect(plateSchema.parse(" abc  123 ")).toBe("ABC 123");
    expect(plateSchema.parse("p-4421")).toBe("P-4421");
    expect(plateSchema.parse("")).toBeNull();
  });

  it("rejects long or malformed plates", () => {
    expect(plateSchema.safeParse("ABCDEFGHIJK").success).toBe(false);
    expect(plateSchema.safeParse("AB$12").success).toBe(false);
    expect(plateSchema.safeParse("-AB12").success).toBe(false);
  });

  it("accepts US states, DC, territories and Canadian provinces", () => {
    for (const code of ["TX", "ca", "DC", "PR", "ON", "qc"]) {
      expect(plateStateSchema.parse(code)).toBe(code.toUpperCase());
    }
    expect(plateStateSchema.parse("")).toBeNull();
  });

  it("rejects codes that are not real states", () => {
    for (const code of ["XX", "ZZ", "T", "TEX", "1A"]) {
      expect(plateStateSchema.safeParse(code).success).toBe(false);
    }
  });

  it("requires a state when a plate is given, and a plate when a state is given", () => {
    const noState = truckFormSchema.safeParse({ ...baseTruck, licensePlate: "ABC123" });
    expect(noState.success).toBe(false);
    expect(noState.error?.issues[0]?.path).toEqual(["plateState"]);

    const noPlate = truckFormSchema.safeParse({ ...baseTruck, plateState: "TX" });
    expect(noPlate.success).toBe(false);
    expect(noPlate.error?.issues[0]?.path).toEqual(["licensePlate"]);

    expect(truckFormSchema.safeParse({ ...baseTruck, licensePlate: "abc123", plateState: "tx" }).success).toBe(true);
  });
});

describe("model year", () => {
  it("accepts strings and numbers within 1980..next year", () => {
    expect(modelYearSchema.parse("2021")).toBe(2021);
    expect(modelYearSchema.parse(1980)).toBe(1980);
    expect(modelYearSchema.parse(String(maxModelYear()))).toBe(maxModelYear());
    expect(modelYearSchema.parse("")).toBeNull();
  });

  it("rejects out-of-range and non-integer years", () => {
    expect(modelYearSchema.safeParse("1979").success).toBe(false);
    expect(modelYearSchema.safeParse(String(maxModelYear() + 1)).success).toBe(false);
    expect(modelYearSchema.safeParse("2020.5").success).toBe(false);
    expect(modelYearSchema.safeParse("twenty").success).toBe(false);
  });

  it("maxModelYear is the next calendar year", () => {
    expect(maxModelYear(new Date("2026-12-21T12:00:00Z"))).toBe(2027);
  });
});

describe("dates", () => {
  const schema = optionalDateSchema("Registration expiry");

  it("accepts real YYYY-MM-DD dates and blank", () => {
    expect(schema.parse("2027-02-28")).toBe("2027-02-28");
    expect(schema.parse("2028-02-29")).toBe("2028-02-29");
    expect(schema.parse("")).toBeNull();
  });

  it("rejects impossible or malformed dates", () => {
    expect(schema.safeParse("2027-02-29").success).toBe(false);
    expect(schema.safeParse("2027-13-01").success).toBe(false);
    expect(schema.safeParse("12/31/2027").success).toBe(false);
    expect(firstMessage(schema.safeParse("2027-04-31"))).toMatch(/valid date/);
  });

  it("rejects dates outside 2000..2100", () => {
    expect(schema.safeParse("1999-12-31").success).toBe(false);
    expect(schema.safeParse("2101-01-01").success).toBe(false);
  });

  it("isCalendarDate", () => {
    expect(isCalendarDate("2026-12-21")).toBe(true);
    expect(isCalendarDate("2026-12-32")).toBe(false);
    expect(isCalendarDate("2026-1-2")).toBe(false);
  });

  it("expiry state mirrors v_compliance_expirations", () => {
    const today = "2026-12-21";
    expect(expiryState(null, today, 30)).toBeNull();
    expect(expiryState("2026-12-20", today, 30)).toBe("expired");
    expect(expiryState("2026-12-21", today, 30)).toBe("expiring");
    expect(expiryState("2027-01-20", today, 30)).toBe("expiring");
    expect(expiryState("2027-01-21", today, 30)).toBe("valid");
  });

  it("date arithmetic across month/year/DST boundaries", () => {
    expect(daysBetween("2026-12-21", "2027-01-20")).toBe(30);
    expect(daysBetween("2027-03-13", "2027-03-15")).toBe(2);
    expect(addDays("2026-12-21", 30)).toBe("2027-01-20");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("today is computed in the company timezone", () => {
    const instant = new Date("2026-12-22T03:30:00Z"); // 21:30 on Dec 21 in Chicago
    expect(calendarDateInTimeZone(instant, "America/Chicago")).toBe("2026-12-21");
    expect(calendarDateInTimeZone(instant, "UTC")).toBe("2026-12-22");
  });
});

describe("unit number", () => {
  it("is required, trimmed and upper-cased", () => {
    expect(unitNumberSchema.parse("  t-114 ")).toBe("T-114");
    expect(unitNumberSchema.safeParse("").success).toBe(false);
    expect(unitNumberSchema.safeParse("   ").success).toBe(false);
  });

  it("enforces the DB length (1..20) and a safe character set", () => {
    expect(unitNumberSchema.safeParse("X".repeat(20)).success).toBe(true);
    expect(unitNumberSchema.safeParse("X".repeat(21)).success).toBe(false);
    expect(unitNumberSchema.safeParse("T,101").success).toBe(false);
    expect(unitNumberSchema.safeParse("-T101").success).toBe(false);
  });
});

describe("truck and trailer forms", () => {
  it("maps a complete truck to DB columns", () => {
    const values = truckFormSchema.parse({
      ...baseTruck,
      vin: "1xkyd49x0lj123456",
      make: " Kenworth ",
      model: "T680",
      modelYear: "2022",
      licensePlate: "ab 1234",
      plateState: "tx",
      odometerMiles: "412,500",
      eldDeviceSerial: "ELD-99",
      annualInspectionDueOn: "2027-03-01",
      registrationExpiresOn: "2027-06-30",
      notes: "  ",
    });
    expect(truckValuesToRow(values)).toEqual({
      unit_number: "T-114",
      vin: "1XKYD49X0LJ123456",
      make: "Kenworth",
      model: "T680",
      model_year: 2022,
      license_plate: "AB 1234",
      plate_state: "TX",
      odometer_miles: 412500,
      eld_device_serial: "ELD-99",
      annual_inspection_due_on: "2027-03-01",
      registration_expires_on: "2027-06-30",
      notes: null,
    });
  });

  it("validates odometer", () => {
    expect(truckFormSchema.safeParse({ ...baseTruck, odometerMiles: "-1" }).success).toBe(false);
    expect(truckFormSchema.safeParse({ ...baseTruck, odometerMiles: "12.5" }).success).toBe(false);
  });

  it("validates trailer type and length", () => {
    const base = { ...baseTruck, unitNumber: "TR-9", trailerType: "reefer", lengthFt: "53" };
    const parsed = trailerFormSchema.parse(base);
    expect(trailerValuesToRow(parsed)).toMatchObject({ unit_number: "TR-9", trailer_type: "reefer", length_ft: 53 });
    expect(trailerFormSchema.safeParse({ ...base, lengthFt: "9" }).success).toBe(false);
    expect(trailerFormSchema.safeParse({ ...base, lengthFt: "61" }).success).toBe(false);
    expect(trailerFormSchema.safeParse({ ...base, trailerType: "hopper" }).success).toBe(false);
  });

  it("caps notes at 2000 characters", () => {
    expect(truckFormSchema.safeParse({ ...baseTruck, notes: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("status change", () => {
  const id = "3f1c2a4e-1b2c-4d5e-8f90-a1b2c3d4e5f6";

  it("requires a known status and a reason", () => {
    expect(changeEquipmentStatusSchema.safeParse({ id, status: "in_shop", reason: "PM service" }).success).toBe(true);
    expect(changeEquipmentStatusSchema.safeParse({ id, status: "in_shop", reason: " " }).success).toBe(false);
    expect(changeEquipmentStatusSchema.safeParse({ id, status: "scrapped", reason: "x".repeat(5) }).success).toBe(false);
    expect(changeEquipmentStatusSchema.safeParse({ id: "nope", status: "retired", reason: "Sold" }).success).toBe(false);
  });
});

describe("search sanitising", () => {
  it("strips PostgREST filter syntax", () => {
    expect(sanitizeFleetSearch("T101,vin.eq.(x)")).toBe("T101 vin.eq. x");
    expect(sanitizeFleetSearch("  hauler   2 ")).toBe("hauler 2");
    expect(sanitizeFleetSearch("*%")).toBe("");
  });
});
