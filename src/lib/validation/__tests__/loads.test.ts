import { describe, expect, it } from "vitest";

import {
  assignLoadSchema,
  cancelLoadSchema,
  centsToDollarsInput,
  emptyLoadForm,
  loadFormSchema,
  loadToFormInput,
  loadValuesToRow,
  parseDollarsToCents,
  updateLoadStatusSchema,
  type LoadFormInput,
} from "../loads";

const valid: LoadFormInput = {
  ...emptyLoadForm("America/Chicago"),
  brokerName: "  Example Logistics ",
  brokerMc: "mc 123456",
  brokerReference: "RC-778",
  pickupAddress: "100 Industrial Pkwy",
  pickupCity: "Dallas",
  pickupState: "tx",
  pickupPostalCode: "75201",
  pickupAtLocal: "2027-01-12T08:00",
  pickupTimezone: "America/Chicago",
  deliveryAddress: "200 Commerce Dr",
  deliveryCity: "Denver",
  deliveryState: "CO",
  deliveryAtLocal: "2027-01-13T08:00",
  deliveryTimezone: "America/Denver",
  rate: "$2,450.5",
  miles: "795",
  deadheadMiles: "0",
  weightLbs: "42,000",
  equipmentType: "reefer",
};

describe("money helpers", () => {
  it("parses dollars to exact cents", () => {
    expect(parseDollarsToCents("2450")).toBe(245000);
    expect(parseDollarsToCents("$2,450.5")).toBe(245050);
    expect(parseDollarsToCents("0.07")).toBe(7);
    expect(parseDollarsToCents("19.99")).toBe(1999);
    expect(parseDollarsToCents("1.234")).toBeNull();
    expect(parseDollarsToCents("-5")).toBeNull();
    expect(parseDollarsToCents("abc")).toBeNull();
  });

  it("formats cents for the form", () => {
    expect(centsToDollarsInput(245050)).toBe("2450.50");
    expect(centsToDollarsInput(7)).toBe("0.07");
  });
});

describe("loadFormSchema", () => {
  it("normalises a valid form and converts stop-local times to UTC", () => {
    const r = loadFormSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.brokerName).toBe("Example Logistics");
    expect(r.data.brokerMc).toBe("MC123456");
    expect(r.data.pickupState).toBe("TX");
    expect(r.data.rate).toBe(245050);
    expect(r.data.miles).toBe(795);
    expect(r.data.deadheadMiles).toBe(0);
    expect(r.data.weightLbs).toBe(42000);
    expect(r.data.equipmentType).toBe("reefer");
    // 08:00 CST = 14:00Z; 08:00 MST = 15:00Z
    expect(r.data.pickupAt).toBe("2027-01-12T14:00:00.000Z");
    expect(r.data.deliveryAt).toBe("2027-01-13T15:00:00.000Z");
    const row = loadValuesToRow(r.data);
    expect(row.rate_cents).toBe(245050);
    expect(row.pickup_timezone).toBe("America/Chicago");
    expect(row.delivery_timezone).toBe("America/Denver");
    expect(row.pickup_facility).toBeNull();
  });

  it("delivery must be after pickup, comparing instants across timezones", () => {
    // 09:00 in Chicago is 08:00 in Denver: same instant → rejected.
    const r = loadFormSchema.safeParse({
      ...valid,
      pickupAtLocal: "2027-01-12T09:00",
      deliveryAtLocal: "2027-01-12T08:00",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]).toMatchObject({ path: ["deliveryAtLocal"], message: "Delivery must be after pickup" });
    const ok = loadFormSchema.safeParse({ ...valid, pickupAtLocal: "2027-01-12T09:00", deliveryAtLocal: "2027-01-12T08:01" });
    expect(ok.success).toBe(true);
  });

  it("rejects a time inside the DST spring-forward gap", () => {
    const r = loadFormSchema.safeParse({ ...valid, pickupAtLocal: "2027-03-14T02:30", deliveryAtLocal: "2027-03-15T08:00" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["pickupAtLocal"]);
  });

  it("requires the core fields", () => {
    const r = loadFormSchema.safeParse(emptyLoadForm("America/Chicago"));
    expect(r.success).toBe(false);
    const paths = new Set(r.error?.issues.map((i) => i.path[0]));
    for (const f of ["brokerName", "pickupAddress", "pickupCity", "pickupState", "pickupAtLocal", "deliveryCity", "rate"]) {
      expect(paths.has(f)).toBe(true);
    }
    expect(paths.has("miles")).toBe(false); // optional
  });

  it("validates numbers, codes and lengths", () => {
    const bad = (patch: Partial<LoadFormInput>) => loadFormSchema.safeParse({ ...valid, ...patch }).success;
    expect(bad({ rate: "12.345" })).toBe(false);
    expect(bad({ rate: "10000000" })).toBe(false);
    expect(bad({ miles: "0" })).toBe(false);
    expect(bad({ miles: "15000.1" })).toBe(false);
    expect(bad({ miles: "15000" })).toBe(true);
    expect(bad({ miles: "12.34" })).toBe(false);
    expect(bad({ deadheadMiles: "-1" })).toBe(false);
    expect(bad({ weightLbs: "200001" })).toBe(false);
    expect(bad({ weightLbs: "200000" })).toBe(true);
    expect(bad({ pickupState: "XX" })).toBe(false);
    expect(bad({ pickupState: "on" })).toBe(true); // Ontario
    expect(bad({ pickupPostalCode: "#" })).toBe(false);
    expect(bad({ pickupPostalCode: "M5V 2T6" })).toBe(true);
    expect(bad({ pickupTimezone: "Mars/Base" })).toBe(false);
    expect(bad({ brokerMc: "MC-12345678" })).toBe(true);
    expect(bad({ brokerMc: "123456789" })).toBe(false);
    expect(bad({ equipmentType: "spaceship" })).toBe(false);
    expect(bad({ specialInstructions: "x".repeat(2001) })).toBe(false);
    expect(bad({ brokerName: "x".repeat(161) })).toBe(false);
  });

  it("round-trips an existing load through the form", () => {
    const parsed = loadFormSchema.parse(valid);
    const form = loadToFormInput({
      ...parsed,
      rateCents: parsed.rate,
    });
    expect(form.pickupAtLocal).toBe("2027-01-12T08:00");
    expect(form.deliveryAtLocal).toBe("2027-01-13T08:00");
    expect(form.rate).toBe("2450.50");
    expect(loadFormSchema.parse(form).pickupAt).toBe(parsed.pickupAt);
  });
});

describe("dispatch action schemas", () => {
  const loadId = "b0000000-0000-4000-8000-000000000001";
  const driverId = "d0000000-0000-4000-8000-000000000001";

  it("assign: none → null and co-driver must differ", () => {
    const r = assignLoadSchema.parse({ loadId, driverId, truckId: "none", trailerId: "", coDriverId: "none", note: "" });
    expect(r).toEqual({ loadId, driverId, truckId: null, trailerId: null, coDriverId: null, note: null });
    expect(assignLoadSchema.safeParse({ loadId, driverId: "", truckId: "none", trailerId: "none", coDriverId: "none", note: "" }).success).toBe(false);
    const same = assignLoadSchema.safeParse({ loadId, driverId, truckId: "none", trailerId: "none", coDriverId: driverId, note: "" });
    expect(same.error?.issues[0]?.path).toEqual(["coDriverId"]);
  });

  it("status updates cannot cancel (cancel needs a reason)", () => {
    expect(updateLoadStatusSchema.safeParse({ loadId, status: "dispatched", note: "" }).success).toBe(true);
    expect(updateLoadStatusSchema.safeParse({ loadId, status: "cancelled", note: "" }).success).toBe(false);
    expect(updateLoadStatusSchema.safeParse({ loadId, status: "lost", note: "" }).success).toBe(false);
  });

  it("cancel requires a real reason", () => {
    expect(cancelLoadSchema.safeParse({ loadId, reason: "  " }).success).toBe(false);
    expect(cancelLoadSchema.safeParse({ loadId, reason: "no" }).success).toBe(false);
    expect(cancelLoadSchema.safeParse({ loadId, reason: "x".repeat(501) }).success).toBe(false);
    expect(cancelLoadSchema.parse({ loadId, reason: "  Shipper cancelled  " }).reason).toBe("Shipper cancelled");
  });
});
