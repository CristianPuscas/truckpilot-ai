import { describe, expect, it } from "vitest";

import { matchNavItem, navForRole, rolesForRoute } from "./nav-config";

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
