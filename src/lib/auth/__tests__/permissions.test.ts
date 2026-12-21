import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { can, canAll, canAny, PERMISSION_KEYS, PERMISSIONS, rolesFor, type Permission } from "../permissions";
import { APP_ROLES, isAppRole, ROLE_LABELS, type AppRole } from "../roles";

/** Expected matrix, written out independently from the implementation (plan §6.6). */
const EXPECTED: Record<Permission, AppRole[]> = {
  "users.manage": ["admin"],
  "settings.manage": ["admin"],
  "drivers.write": ["admin", "safety"],
  "drivers.delete": ["admin"],
  "fleet.write": ["admin", "dispatcher"],
  "fleet.delete": ["admin"],
  "assignments.write": ["admin", "dispatcher"],
  "loads.write": ["admin", "dispatcher"],
  "loads.reopen": ["admin"],
  "duty_events.write": ["admin", "safety"],
  "corrections.request": ["admin", "dispatcher", "safety"],
  "corrections.review": ["admin", "safety"],
  "documents.upload": ["admin", "dispatcher", "safety"],
  "documents.review": ["admin", "safety"],
  "documents.delete": ["admin"],
  "violations.manage": ["admin", "safety"],
  "safety.access": ["admin", "safety"],
  "audit.read": ["admin", "safety"],
  "reports.financial": ["admin", "dispatcher"],
  "reports.compliance": ["admin", "safety"],
  "reports.operations": ["admin", "dispatcher", "safety"],
  "ai.use": ["admin", "dispatcher", "safety"],
};

describe("roles", () => {
  it("has exactly the three staff roles, with labels", () => {
    expect([...APP_ROLES]).toEqual(["admin", "dispatcher", "safety"]);
    for (const role of APP_ROLES) expect(ROLE_LABELS[role]).toBeTruthy();
  });

  it("isAppRole accepts only known roles", () => {
    expect(isAppRole("admin")).toBe(true);
    expect(isAppRole("driver")).toBe(false);
    expect(isAppRole("Admin")).toBe(false);
    expect(isAppRole(null)).toBe(false);
    expect(isAppRole(1)).toBe(false);
  });
});

describe("PERMISSIONS", () => {
  it("matches the plan's permission matrix exactly", () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const key of PERMISSION_KEYS) {
      expect([...PERMISSIONS[key]].sort(), key).toEqual([...EXPECTED[key]].sort());
    }
  });

  it.each(PERMISSION_KEYS)("can(role, %s) follows the matrix for every role", (p) => {
    for (const role of APP_ROLES) {
      expect(can(role, p)).toBe(EXPECTED[p].includes(role));
    }
  });

  it("admin holds every permission", () => {
    for (const p of PERMISSION_KEYS) expect(can("admin", p)).toBe(true);
  });

  it("dispatcher cannot manage users/settings or review compliance items", () => {
    for (const p of [
      "users.manage",
      "settings.manage",
      "drivers.write",
      "duty_events.write",
      "corrections.review",
      "documents.review",
      "violations.manage",
      "safety.access",
      "audit.read",
      "reports.compliance",
    ] as const) {
      expect(can("dispatcher", p), p).toBe(false);
    }
  });

  it("safety cannot dispatch loads or manage fleet/users", () => {
    for (const p of ["loads.write", "fleet.write", "fleet.delete", "assignments.write", "users.manage", "reports.financial"] as const) {
      expect(can("safety", p), p).toBe(false);
    }
  });

  it("denies everything without a role", () => {
    fc.assert(
      fc.property(fc.constantFrom(...PERMISSION_KEYS), (p) => {
        expect(can(null, p)).toBe(false);
        expect(can(undefined, p)).toBe(false);
      }),
    );
  });

  it("rolesFor / canAll / canAny are consistent with can", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...APP_ROLES),
        fc.subarray([...PERMISSION_KEYS], { minLength: 1 }),
        (role, ps) => {
          expect(canAll(role, ps)).toBe(ps.every((p) => rolesFor(p).includes(role)));
          expect(canAny(role, ps)).toBe(ps.some((p) => can(role, p)));
        },
      ),
    );
  });

  it("settings navigation per role: profile for all, users/company admin only", () => {
    const visible = (role: AppRole) =>
      ["profile", ...(can(role, "users.manage") ? ["users"] : []), ...(can(role, "settings.manage") ? ["company"] : [])];
    expect(visible("admin")).toEqual(["profile", "users", "company"]);
    expect(visible("dispatcher")).toEqual(["profile"]);
    expect(visible("safety")).toEqual(["profile"]);
  });
});
