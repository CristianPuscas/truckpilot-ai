import { describe, expect, it } from "vitest";

import { APP_ROLES } from "@/lib/auth/roles";

import { canAccessPath, matchNavItem, navForRole, NAV_ITEMS, rolesForPath, rolesForRoute } from "./nav-config";

const titles = (role: Parameters<typeof navForRole>[0]) =>
  navForRole(role).flatMap((g) => g.items.map((i) => i.href));

describe("nav per role (§6.5)", () => {
  it("admin sees every module", () => {
    expect(titles("admin")).toEqual([
      "/dashboard", "/drivers", "/trucks", "/loads",
      "/hos", "/cycle", "/documents", "/safety",
      "/reports", "/assistant",
      "/settings",
    ]);
  });

  it("dispatcher does not see Safety & Compliance", () => {
    const t = titles("dispatcher");
    expect(t).not.toContain("/safety");
    expect(t).toEqual([
      "/dashboard", "/drivers", "/trucks", "/loads",
      "/hos", "/cycle", "/documents",
      "/reports", "/assistant",
      "/settings",
    ]);
  });

  it("safety sees everything incl. Safety & Compliance", () => {
    expect(titles("safety")).toContain("/safety");
    expect(titles("safety")).toHaveLength(11);
  });

  it("no role → no nav", () => {
    expect(navForRole(null)).toEqual([]);
  });

  it("keeps group order and labels", () => {
    expect(navForRole("dispatcher").map((g) => g.label)).toEqual([
      "Operations", "Compliance", "Insights", "Admin",
    ]);
  });
});

describe("route helpers", () => {
  it("rolesForRoute matches the nav filter", () => {
    expect(rolesForRoute("/safety")).toEqual(["admin", "safety"]);
    expect(rolesForRoute("/drivers")).toEqual(["admin", "dispatcher", "safety"]);
  });

  it("matches nested paths to their module", () => {
    expect(matchNavItem("/settings/users")?.href).toBe("/settings");
    expect(matchNavItem("/drivers/123")?.href).toBe("/drivers");
    expect(matchNavItem("/nope")).toBeUndefined();
  });
});

describe("route → roles (Proxy 403 layer and page guards)", () => {
  it("settings: every role for the module and profile, admin only for users/company", () => {
    expect(rolesForPath("/settings")).toEqual(["admin", "dispatcher", "safety"]);
    expect(rolesForPath("/settings/profile")).toEqual(["admin", "dispatcher", "safety"]);
    expect(rolesForPath("/settings/users")).toEqual(["admin"]);
    expect(rolesForPath("/settings/users/123")).toEqual(["admin"]);
    expect(rolesForPath("/settings/company")).toEqual(["admin"]);
    expect(rolesForRoute("/settings/users")).toEqual(["admin"]);
  });

  it("does not treat look-alike prefixes as sub-routes", () => {
    expect(rolesForPath("/settings/usersfoo")).toEqual(["admin", "dispatcher", "safety"]);
    expect(rolesForPath("/safetyx")).toBeNull();
  });

  it("nested record routes inherit their module", () => {
    expect(rolesForPath("/safety/abc")).toEqual(["admin", "safety"]);
    expect(rolesForPath("/drivers/2b1f0f3e-0000-4000-8000-000000000000")).toEqual(rolesForRoute("/drivers"));
    expect(rolesForPath("/loads/x")).toEqual(rolesForRoute("/loads"));
    expect(rolesForPath("/hos/x")).toEqual(rolesForRoute("/hos"));
  });

  it("non-module paths have no rule", () => {
    for (const p of ["/", "/login", "/set-password", "/auth/signout", "/api/x", "/access-denied", "/nope"]) {
      expect(rolesForPath(p)).toBeNull();
    }
    expect(() => rolesForRoute("/nope")).toThrow();
  });

  it("canAccessPath: dispatcher is denied Safety and admin settings, allowed elsewhere", () => {
    expect(canAccessPath("dispatcher", "/safety")).toBe(false);
    expect(canAccessPath("dispatcher", "/settings/users")).toBe(false);
    expect(canAccessPath("dispatcher", "/settings/company")).toBe(false);
    expect(canAccessPath("dispatcher", "/settings/profile")).toBe(true);
    expect(canAccessPath("dispatcher", "/dashboard")).toBe(true);
    expect(canAccessPath("dispatcher", "/drivers/abc")).toBe(true);
    expect(canAccessPath("dispatcher", "/login")).toBe(true);
  });

  it("safety: denied admin settings only", () => {
    expect(canAccessPath("safety", "/safety")).toBe(true);
    expect(canAccessPath("safety", "/settings/users")).toBe(false);
    expect(canAccessPath("safety", "/settings/company")).toBe(false);
  });

  it("admin can open every module and sub-route", () => {
    for (const item of NAV_ITEMS) expect(canAccessPath("admin", item.href)).toBe(true);
    expect(canAccessPath("admin", "/settings/users")).toBe(true);
    expect(canAccessPath("admin", "/settings/company")).toBe(true);
  });

  it("module rules agree with the sidebar for every role", () => {
    for (const role of APP_ROLES) {
      const visible = navForRole(role).flatMap((g) => g.items.map((i) => i.href));
      for (const item of NAV_ITEMS) {
        expect(canAccessPath(role, item.href)).toBe(visible.includes(item.href));
      }
    }
  });
});
