import {
  BarChart3,
  CalendarRange,
  Clock,
  FileText,
  LayoutDashboard,
  Route,
  Settings,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
  type LucideIcon,
} from "lucide-react";

import { reportSubRoutePermissions } from "@/domain/reports/catalog";
import { can, type Permission } from "@/lib/auth/permissions";
import { APP_ROLES, type AppRole } from "@/lib/auth/roles";

/**
 * Sidebar navigation per role (ARCHITECTURE_PLAN §6.5). The same map drives
 * the sidebar, breadcrumbs and the `requireRole` guard of each module page,
 * so what a role sees and what it may open never drift apart.
 */

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Visible when the role holds this permission (§6.6). Omit = every staff role. */
  permission?: Permission;
  /** Phase the module ships in (placeholder pages say so honestly). */
  phase: number;
  /** One-line purpose, used by placeholder pages and tooltips. */
  description: string;
};

export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Operations",
    items: [
      {
        title: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        phase: 1,
        description: "Fleet status, loads and compliance at a glance.",
      },
      {
        title: "Drivers",
        href: "/drivers",
        icon: Users,
        phase: 2,
        description: "Driver records, CDL details, assignments and availability.",
      },
      {
        title: "Fleet",
        href: "/trucks",
        icon: Truck,
        phase: 2,
        description: "Trucks and trailers, equipment status and assignments.",
      },
      {
        title: "Dispatch / Loads",
        href: "/loads",
        icon: Route,
        phase: 4,
        description: "Create loads, assign drivers and equipment, track status.",
      },
    ],
  },
  {
    label: "Compliance",
    items: [
      {
        title: "Hours of Service",
        href: "/hos",
        icon: Clock,
        phase: 3,
        description: "Duty-status logs, ELD-style timeline and remaining hours.",
      },
      {
        title: "Cycle Calculator",
        href: "/cycle",
        icon: CalendarRange,
        phase: 3,
        description: "60/7 and 70/8 recap, projected availability and 34-hour restarts.",
      },
      {
        title: "Documents",
        href: "/documents",
        icon: FileText,
        phase: 4,
        description: "BOLs, PODs, rate confirmations, CDLs and expiration alerts.",
      },
      {
        title: "Safety & Compliance",
        href: "/safety",
        icon: ShieldCheck,
        permission: "safety.access",
        phase: 5,
        description: "Log reviews, violations, investigations and the audit trail.",
      },
    ],
  },
  {
    label: "Insights",
    items: [
      {
        title: "Reports",
        href: "/reports",
        icon: BarChart3,
        permission: "reports.operations",
        phase: 5,
        description: "Driver activity, load performance, revenue and compliance reports.",
      },
      {
        title: "AI Assistant",
        href: "/assistant",
        icon: Sparkles,
        permission: "ai.use",
        phase: 6,
        description: "Ask about HOS, loads and documents using verified app data.",
      },
    ],
  },
  {
    label: "Admin",
    items: [
      {
        title: "Settings",
        href: "/settings",
        icon: Settings,
        phase: 1,
        description: "Your profile; admins also manage users and company settings.",
      },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export function canSeeNavItem(role: AppRole | null | undefined, item: NavItem): boolean {
  if (!role) return false;
  return item.permission ? can(role, item.permission) : true;
}

/** Groups with only the items `role` may see; empty groups are dropped. */
export function navForRole(role: AppRole | null | undefined): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.filter((i) => canSeeNavItem(role, i)),
  })).filter((g) => g.items.length > 0);
}

export function getNavItem(href: string): NavItem {
  const item = NAV_ITEMS.find((i) => i.href === href);
  if (!item) throw new Error(`Unknown nav item: ${href}`);
  return item;
}

/**
 * Sub-routes that need more than access to their parent module. Settings is
 * open to every role (own profile), but these pages are admin-only.
 */
export const SUB_ROUTE_PERMISSIONS: Record<string, Permission> = {
  "/settings/users": "users.manage",
  "/settings/company": "settings.manage",
  // Compliance / financial reports (and their CSV export) inside /reports (§6.6).
  ...reportSubRoutePermissions(),
};

function pathMatches(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Roles allowed to open `pathname` (any depth, e.g. `/drivers/<id>`), derived
 * from the nav map plus SUB_ROUTE_PERMISSIONS. `null` = not an app module
 * route (public/auth pages, API, unknown paths), i.e. no role rule applies.
 */
export function rolesForPath(pathname: string): AppRole[] | null {
  const sub = Object.keys(SUB_ROUTE_PERMISSIONS)
    .filter((href) => pathMatches(pathname, href))
    .sort((a, b) => b.length - a.length)[0];
  if (sub) return APP_ROLES.filter((r) => can(r, SUB_ROUTE_PERMISSIONS[sub]!));
  const item = matchNavItem(pathname);
  if (!item) return null;
  return APP_ROLES.filter((r) => canSeeNavItem(r, item));
}

/** Roles allowed to open a module route — pass to `requireRole()` in the page. */
export function rolesForRoute(href: string): AppRole[] {
  const roles = rolesForPath(href);
  if (!roles) throw new Error(`Unknown route: ${href}`);
  return roles;
}

/**
 * Optimistic route check used by the Proxy for the HTTP status only (403).
 * True when no rule applies. The real enforcement is `requireRole()` (DB
 * profile) in each page plus RLS.
 */
export function canAccessPath(role: AppRole, pathname: string): boolean {
  const roles = rolesForPath(pathname);
  return roles === null || roles.includes(role);
}

/** The nav item that owns `pathname` (longest matching prefix). */
export function matchNavItem(pathname: string): NavItem | undefined {
  return NAV_ITEMS.filter((i) => pathMatches(pathname, i.href)).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
}

export function isNavItemActive(pathname: string, item: NavItem): boolean {
  return matchNavItem(pathname)?.href === item.href;
}
