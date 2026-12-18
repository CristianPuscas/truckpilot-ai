import type { ReactNode } from "react";
import { Suspense } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { SettingsNav, type SettingsNavItem } from "@/components/settings/settings-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { can } from "@/lib/auth/permissions";
import { getCurrentStaff } from "@/lib/auth/session";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1600px]">
      <PageHeader title="Settings" description="Your profile, staff accounts and company-wide configuration." />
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

async function RoleAwareSettingsNav() {
  const staff = await getCurrentStaff();
  const items: SettingsNavItem[] = [
    { key: "profile", href: "/settings/profile", label: "Profile", description: "Name, phone and password" },
  ];
  if (can(staff?.role, "users.manage")) {
    items.push({ key: "users", href: "/settings/users", label: "Users", description: "Staff accounts and roles" });
  }
  if (can(staff?.role, "settings.manage")) {
    items.push({ key: "company", href: "/settings/company", label: "Company", description: "HOS rules and thresholds" });
  }
  return <SettingsNav items={items} />;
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
