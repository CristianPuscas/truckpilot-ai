import { describe, expect, it } from "vitest";

import { CRON_SECRET_MIN_LENGTH, isAuthorizedCronRequest, usableCronSecret } from "../cron-auth";

// Obviously fake test value (not a real secret).
const SECRET = "test-cron-secret-not-real-".padEnd(48, "x");

describe("isAuthorizedCronRequest", () => {
  it("accepts the exact bearer header", () => {
    expect(isAuthorizedCronRequest(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it.each([
    ["missing header", null],
    ["empty header", ""],
    ["no Bearer prefix", SECRET],
    ["lowercase scheme", `bearer ${SECRET}`],
    ["wrong secret", `Bearer ${SECRET.slice(0, -1)}y`],
    ["prefix of the secret", `Bearer ${SECRET.slice(0, 20)}`],
    ["secret plus suffix", `Bearer ${SECRET}x`],
    ["oversized header", `Bearer ${"a".repeat(5000)}`],
  ])("rejects %s", (_label, header) => {
    expect(isAuthorizedCronRequest(header, SECRET)).toBe(false);
  });

  it("refuses everything when the secret is unset or too short", () => {
    expect(isAuthorizedCronRequest("Bearer ", "")).toBe(false);
    expect(isAuthorizedCronRequest("Bearer undefined", undefined)).toBe(false);
    const short = "s".repeat(CRON_SECRET_MIN_LENGTH - 1);
    expect(isAuthorizedCronRequest(`Bearer ${short}`, short)).toBe(false);
    expect(usableCronSecret(short)).toBeNull();
    expect(usableCronSecret(`  ${SECRET}  `)).toBe(SECRET);
  });
});
