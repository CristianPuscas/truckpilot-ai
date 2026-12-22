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

import { useT } from "@/i18n/client";
import type { Translator } from "@/i18n/translator";

import { matchNavItem, NAV_GROUPS } from "./nav-config";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Known sub-segments come from nav `segments.<segment>`; UUIDs read "Details"; others are humanized. */
function labelFor(segment: string, t: Translator<"nav">): string {
  if (UUID_RE.test(segment)) return t("segments.details");
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // keep the raw segment
  }
  const text = decoded.replace(/[-_]/g, " ");
  return t.dynamic(`segments.${segment}`, undefined, text.charAt(0).toUpperCase() + text.slice(1));
}

export function Breadcrumbs() {
  const pathname = usePathname();
  const t = useT("nav");
  const item = matchNavItem(pathname);
  const group = item ? NAV_GROUPS.find((g) => g.items.includes(item)) : undefined;

  const crumbs: Array<{ label: string; href: string }> = [];
  if (item) {
    crumbs.push({ label: t.dynamic(`items.${item.key}.title`, undefined, item.title), href: item.href });
    const rest = pathname.slice(item.href.length).split("/").filter(Boolean);
    let href = item.href;
    for (const seg of rest) {
      href += `/${seg}`;
      crumbs.push({ label: labelFor(seg, t), href });
    }
  } else {
    let href = "";
    for (const seg of pathname.split("/").filter(Boolean)) {
      href += `/${seg}`;
      crumbs.push({ label: labelFor(seg, t), href });
    }
  }

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-[13px]">
        {group ? (
          <>
            <BreadcrumbItem className="hidden text-muted-foreground lg:inline-flex">
              {t.dynamic(`groups.${group.key}`, undefined, group.label)}
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden lg:block" />
          </>
        ) : null}
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={c.href}>
              <BreadcrumbItem className="min-w-0">
                {last ? (
                  <BreadcrumbPage className="truncate font-medium" title={c.label}>
                    {c.label}
                  </BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={c.href} className="truncate" title={c.label}>
                      {c.label}
                    </Link>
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
