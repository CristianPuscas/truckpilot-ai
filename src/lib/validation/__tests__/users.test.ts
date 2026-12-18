import { describe, expect, it } from "vitest";

import {
  changeRoleSchema,
  createUserWithPasswordSchema,
  inviteUserSchema,
  setUserActiveSchema,
  updateProfileSchema,
} from "../users";

const UUID = "3f1c7f9e-8a0b-4c1d-9e2f-0a1b2c3d4e5f";

describe("inviteUserSchema", () => {
  it("normalizes and accepts a valid invite", () => {
    expect(inviteUserSchema.parse({ email: " New.User@Example.COM", fullName: "  Pat Lee ", role: "safety" })).toEqual({
      email: "new.user@example.com",
      fullName: "Pat Lee",
      role: "safety",
    });
  });

  it.each([
    [{ email: "x", fullName: "A", role: "admin" }, "email"],
    [{ email: "a@b.co", fullName: "   ", role: "admin" }, "fullName"],
    [{ email: "a@b.co", fullName: "A".repeat(121), role: "admin" }, "fullName"],
    [{ email: "a@b.co", fullName: "A", role: "driver" }, "role"],
    [{ email: "a@b.co", fullName: "A", role: "" }, "role"],
  ])("rejects %j", (input, field) => {
    const r = inviteUserSchema.safeParse(input);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path[0]).toBe(field);
  });
});

describe("createUserWithPasswordSchema", () => {
  it("requires a strong temporary password", () => {
    const base = { email: "a@b.co", fullName: "A", role: "dispatcher" as const };
    expect(createUserWithPasswordSchema.safeParse({ ...base, temporaryPassword: "short" }).success).toBe(false);
    expect(createUserWithPasswordSchema.safeParse({ ...base, temporaryPassword: "Temporary-Pass-1" }).success).toBe(true);
  });
});

describe("changeRoleSchema / setUserActiveSchema", () => {
  it("requires a uuid and a valid role", () => {
    expect(changeRoleSchema.safeParse({ userId: UUID, role: "admin" }).success).toBe(true);
    expect(changeRoleSchema.safeParse({ userId: "1", role: "admin" }).success).toBe(false);
    expect(changeRoleSchema.safeParse({ userId: UUID, role: "superuser" }).success).toBe(false);
  });

  it("requires a boolean active flag", () => {
    expect(setUserActiveSchema.safeParse({ userId: UUID, active: false }).success).toBe(true);
    expect(setUserActiveSchema.safeParse({ userId: UUID, active: "false" }).success).toBe(false);
  });
});

describe("updateProfileSchema", () => {
  it("turns an empty phone into null", () => {
    expect(updateProfileSchema.parse({ fullName: "Pat", phone: "  " })).toEqual({ fullName: "Pat", phone: null });
  });

  it.each(["+1 555-0100", "(555) 010-0199", "555.010.0100"])("accepts phone %j", (phone) => {
    expect(updateProfileSchema.safeParse({ fullName: "Pat", phone }).success).toBe(true);
  });

  it.each(["abc", "12", "+1 555 0100 ext. 22", "555-0100; drop table"])("rejects phone %j", (phone) => {
    expect(updateProfileSchema.safeParse({ fullName: "Pat", phone }).success).toBe(false);
  });
});
