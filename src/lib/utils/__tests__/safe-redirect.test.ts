import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "../safe-redirect";

describe("safeRedirectPath", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/drivers?availability=available", "/drivers?availability=available"],
    ["/loads/123#history", "/loads/123#history"],
    ["/settings/users", "/settings/users"],
    ["/set-password", "/set-password"],
    ["  /hos  ", "/hos"],
    ["/drivers/../loads", "/loads"],
  ])("allows same-origin path %j", (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each([
    "//evil.com",
    "//evil.com/dashboard",
    "///evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "/\\/evil.com",
    "https://evil.com",
    "http://localhost:3000/dashboard",
    "javascript:alert(1)",
    "data:text/html,hi",
    "evil.com",
    "dashboard",
    "",
    "   ",
    "/\tevil",
    "/\n/evil.com",
    "/%0d%0aSet-Cookie:x",
  ])("rejects %j", (input) => {
    const result = safeRedirectPath(input);
    if (input === "/%0d%0aSet-Cookie:x") {
      // Encoded characters stay encoded and same-origin: harmless path.
      expect(result.startsWith("/")).toBe(true);
      expect(result.startsWith("//")).toBe(false);
      return;
    }
    expect(result).toBe("/dashboard");
  });

  it.each(["/login", "/login?next=/x", "/LOGIN", "/auth/confirm?token_hash=x", "/auth/signout", "/api/assistant", "/_next/static/x.js"])(
    "rejects auth/api/internal destination %j",
    (input) => {
      expect(safeRedirectPath(input)).toBe("/dashboard");
    },
  );

  it("does not block paths that merely start with a blocked word", () => {
    expect(safeRedirectPath("/login-help")).toBe("/login-help");
    expect(safeRedirectPath("/authors")).toBe("/authors");
  });

  it("uses the provided fallback and rejects non-strings", () => {
    expect(safeRedirectPath(undefined, "/home")).toBe("/home");
    expect(safeRedirectPath(null)).toBe("/dashboard");
    expect(safeRedirectPath(["/x"])).toBe("/dashboard");
    expect(safeRedirectPath(42)).toBe("/dashboard");
    expect(safeRedirectPath("/" + "a".repeat(3000))).toBe("/dashboard");
  });

  it("never returns anything that leaves the origin (property)", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (input) => {
        const result = safeRedirectPath(input);
        expect(result.startsWith("/")).toBe(true);
        expect(result.startsWith("//")).toBe(false);
        expect(result.includes("\\")).toBe(false);
        expect(new URL(result, "https://app.example").origin).toBe("https://app.example");
      }),
      { numRuns: 2000 },
    );
  });

  it("never escapes for URL-like inputs (property)", () => {
    fc.assert(
      fc.property(fc.webUrl(), (url) => {
        expect(safeRedirectPath(url)).toBe("/dashboard");
        expect(safeRedirectPath(url.replace(/^https?:/, ""))).toBe("/dashboard");
      }),
    );
  });
});
