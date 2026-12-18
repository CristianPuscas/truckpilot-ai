import { describe, expect, it } from "vitest";

import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  passwordSchema,
  setPasswordSchema,
} from "../auth";

describe("loginSchema", () => {
  it("normalizes email and accepts any non-empty password", () => {
    const r = loginSchema.parse({ email: "  Demo.Admin@TruckPilot-Demo.test ", password: "x" });
    expect(r.email).toBe("demo.admin@truckpilot-demo.test");
  });

  it.each([
    [{ email: "", password: "x" }, "email"],
    [{ email: "not-an-email", password: "x" }, "email"],
    [{ email: "a@b.co", password: "" }, "password"],
  ])("rejects %j", (input, field) => {
    const r = loginSchema.safeParse(input);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path[0]).toBe(field);
  });
});

describe("forgotPasswordSchema", () => {
  it("requires a valid email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "ops@example.com" }).success).toBe(true);
    expect(forgotPasswordSchema.safeParse({ email: "ops@" }).success).toBe(false);
  });
});

describe("passwordSchema", () => {
  it.each(["Correct-Horse-9", "abcdefghijk1", "long passphrase 2026!"])("accepts %j", (pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(true);
  });

  it.each([
    ["short1!", "fewer than 12 chars"],
    ["abcdefghijklmnop", "letters only"],
    ["123456789012", "digits only"],
    [" leadingspace1", "leading space"],
    ["trailingspace1 ", "trailing space"],
    ["a1".repeat(40), "longer than 72"],
  ])("rejects %j (%s)", (pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(false);
  });
});

describe("setPasswordSchema", () => {
  it("requires matching confirmation", () => {
    const ok = setPasswordSchema.safeParse({ password: "Correct-Horse-9", confirmPassword: "Correct-Horse-9" });
    expect(ok.success).toBe(true);
    const bad = setPasswordSchema.safeParse({ password: "Correct-Horse-9", confirmPassword: "Correct-Horse-8" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });
});

describe("changePasswordSchema", () => {
  it("rejects reusing the current password", () => {
    const r = changePasswordSchema.safeParse({
      currentPassword: "Correct-Horse-9",
      password: "Correct-Horse-9",
      confirmPassword: "Correct-Horse-9",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === "password")).toBe(true);
  });

  it("accepts a valid change", () => {
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "old",
        password: "Brand-New-Pass-1",
        confirmPassword: "Brand-New-Pass-1",
      }).success,
    ).toBe(true);
  });
});
