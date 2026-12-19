import { describe, expect, it } from "vitest";

import { appRoleFromClaims, mustChangePasswordFromClaims } from "../claims";

describe("appRoleFromClaims", () => {
  it("reads app_metadata.app_role", () => {
    expect(appRoleFromClaims({ sub: "u", app_metadata: { app_role: "dispatcher" } })).toBe("dispatcher");
  });

  it("ignores user_metadata (user-editable)", () => {
    expect(appRoleFromClaims({ sub: "u", user_metadata: { app_role: "admin" } })).toBeNull();
  });

  it("rejects unknown roles and malformed input", () => {
    expect(appRoleFromClaims({ app_metadata: { app_role: "driver" } })).toBeNull();
    expect(appRoleFromClaims({ app_metadata: "admin" })).toBeNull();
    expect(appRoleFromClaims(null)).toBeNull();
    expect(appRoleFromClaims(undefined)).toBeNull();
  });
});

describe("mustChangePasswordFromClaims", () => {
  it("is true only for app_metadata.must_change_password === true", () => {
    expect(mustChangePasswordFromClaims({ app_metadata: { must_change_password: true } })).toBe(true);
    expect(mustChangePasswordFromClaims({ app_metadata: { must_change_password: "true" } })).toBe(false);
    expect(mustChangePasswordFromClaims({ app_metadata: {} })).toBe(false);
    expect(mustChangePasswordFromClaims(null)).toBe(false);
  });

  it("ignores the legacy user_metadata flag (user-editable)", () => {
    expect(mustChangePasswordFromClaims({ user_metadata: { must_change_password: true } })).toBe(false);
  });

  it("works on an Auth User object too", () => {
    expect(
      mustChangePasswordFromClaims({ id: "u", app_metadata: { provider: "email", must_change_password: true } }),
    ).toBe(true);
  });
});
