import { describe, expect, it } from "vitest";

import { dbFailure, mapDbError, mapDbErrorCode } from "../db-errors";

describe("mapDbErrorCode", () => {
  it.each([
    ["23505", "CONFLICT"],
    ["23503", "CONFLICT"],
    ["23P01", "CONFLICT"],
    ["23514", "VALIDATION"],
    ["22P02", "VALIDATION"],
    ["23502", "VALIDATION"],
    ["22001", "VALIDATION"],
    ["42501", "FORBIDDEN"],
    ["PGRST301", "FORBIDDEN"],
    ["P0001", "RULE"],
    ["PGRST116", "NOT_FOUND"],
    ["XX000", "UNKNOWN"],
  ])("Postgres/PostgREST %s → %s", (code, expected) => {
    expect(mapDbErrorCode({ code, message: "x" })).toBe(expected);
  });

  it.each([
    ["email_exists", "CONFLICT"],
    ["user_already_exists", "CONFLICT"],
    ["weak_password", "VALIDATION"],
    ["same_password", "VALIDATION"],
    ["user_banned", "FORBIDDEN"],
    ["not_admin", "FORBIDDEN"],
    ["user_not_found", "NOT_FOUND"],
  ])("Supabase Auth %s → %s", (code, expected) => {
    expect(mapDbErrorCode({ code, status: 400 })).toBe(expected);
  });

  it("falls back to HTTP status", () => {
    expect(mapDbErrorCode({ status: 403 })).toBe("FORBIDDEN");
    expect(mapDbErrorCode({ status: 404 })).toBe("NOT_FOUND");
    expect(mapDbErrorCode({ status: 409 })).toBe("CONFLICT");
    expect(mapDbErrorCode({ status: 422 })).toBe("VALIDATION");
    expect(mapDbErrorCode({ status: 500 })).toBe("UNKNOWN");
  });

  it("handles non-objects", () => {
    expect(mapDbErrorCode(null)).toBe("UNKNOWN");
    expect(mapDbErrorCode(undefined)).toBe("UNKNOWN");
    expect(mapDbErrorCode("boom")).toBe("UNKNOWN");
  });
});

describe("mapDbError", () => {
  it("surfaces our own RULE messages (P0001) verbatim", () => {
    expect(mapDbError({ code: "P0001", message: "Cannot demote the last active admin" })).toEqual({
      code: "RULE",
      message: "Cannot demote the last active admin",
    });
  });

  it("never leaks raw Postgres messages for other codes", () => {
    const raw = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "profiles_email_key"',
      details: "Key (email)=(a@b.c) already exists.",
    };
    const mapped = mapDbError(raw);
    expect(mapped.code).toBe("CONFLICT");
    expect(mapped.message).not.toContain("profiles_email_key");
    expect(mapped.message).not.toContain("a@b.c");

    const rls = mapDbError({ code: "42501", message: 'new row violates row-level security policy for table "drivers"' });
    expect(rls).toEqual({ code: "FORBIDDEN", message: expect.not.stringContaining("drivers") });
  });

  it("uses a friendly in-use message for FK violations", () => {
    expect(mapDbError({ code: "23503", message: "x" }).message).toMatch(/in use/i);
  });

  it("allows per-call message overrides", () => {
    expect(mapDbError({ code: "23505" }, { CONFLICT: "Driver code already used." })).toEqual({
      code: "CONFLICT",
      message: "Driver code already used.",
    });
    expect(mapDbError({ code: "P0001", message: "db text" }, { RULE: "Custom" }).message).toBe("Custom");
  });

  it("falls back to a generic message for empty or huge RULE messages", () => {
    expect(mapDbError({ code: "P0001", message: "" }).message).toMatch(/business rule/i);
    expect(mapDbError({ code: "P0001", message: "x".repeat(400) }).message).toMatch(/business rule/i);
  });

  it("dbFailure wraps into an ActionResult failure", () => {
    expect(dbFailure({ code: "PGRST116" })).toEqual({
      ok: false,
      error: { code: "NOT_FOUND", message: expect.any(String) },
    });
  });
});
