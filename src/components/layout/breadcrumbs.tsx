"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

import { matchNavItem, NAV_GROUPS } from "./nav-config";

/** Readable labels for known sub-segments; unknown ones are humanized. */
const SEGMENT_LABELS: Record<string, string> = {
  profile: "Profile",
  users: "Users",
  company: "Company",
  new: "New",
  edit: "Edit",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function labelFor(segment: string): string {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
  if (UUID_RE.test(segment)) return "Details";
  const text = decodeURIComponent(segment).replace(/[-_]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Breadcrumbs() {
  const pathname = usePathname();
  const item = matchNavItem(pathname);
  const group = item ? NAV_GROUPS.find((g) => g.items.includes(item)) : undefined;

  const crumbs: Array<{ label: string; href: string }> = [];
  if (item) {
    crumbs.push({ label: item.title, href: item.href });
    const rest = pathname.slice(item.href.length).split("/").filter(Boolean);
    let href = item.href;
    for (const seg of rest) {
      href += `/${seg}`;
      crumbs.push({ label: labelFor(seg), href });
    }
  } else {
    let href = "";
    for (const seg of pathname.split("/").filter(Boolean)) {
      href += `/${seg}`;
      crumbs.push({ label: labelFor(seg), href });
    }
  }

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-[13px]">
        {group ? (
          <>
            <BreadcrumbItem className="hidden text-muted-foreground md:inline-flex">
              {group.label}
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden md:block" />
          </>
        ) : null}
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={c.href}>
              <BreadcrumbItem className="min-w-0">
                {last ? (
                  <BreadcrumbPage className="truncate font-medium">{c.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={c.href}>{c.label}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {last ? null : <BreadcrumbSeparator />}
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
