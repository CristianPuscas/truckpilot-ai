import type { ReactNode } from "react";
import { Suspense } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { PageHeaderSkeleton } from "@/components/shared/skeletons";
import { SettingsNav, type SettingsNavItem } from "@/components/settings/settings-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { getT } from "@/i18n/server";
import { can } from "@/lib/auth/permissions";
import { getCurrentStaff } from "@/lib/auth/session";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1600px]">
      <Suspense fallback={<PageHeaderSkeleton />}>
        <SettingsHeader />
      </Suspense>
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <Suspense fallback={<SettingsNavSkeleton />}>
            <RoleAwareSettingsNav />
          </Suspense>
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}

async function SettingsHeader() {
  const t = await getT("settings");
  return <PageHeader title={t("title")} description={t("description")} />;
}

async function RoleAwareSettingsNav() {
  const [staff, t] = await Promise.all([getCurrentStaff(), getT("settings")]);
  const items: SettingsNavItem[] = [
    { key: "profile", href: "/settings/profile", label: t("nav.profile"), description: t("nav.profileDescription") },
  ];
  if (can(staff?.role, "users.manage")) {
    items.push({ key: "users", href: "/settings/users", label: t("nav.users"), description: t("nav.usersDescription") });
  }
  if (can(staff?.role, "settings.manage")) {
    items.push({
      key: "company",
      href: "/settings/company",
      label: t("nav.company"),
      description: t("nav.companyDescription"),
    });
  }
  return <SettingsNav items={items} label={t("nav.label")} />;
}

function SettingsNavSkeleton() {
  return (
    <div className="flex gap-2 lg:flex-col" aria-hidden>
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-12 w-36 lg:w-full" />
      ))}
    </div>
  );
}
