import { Suspense } from "react";

import { AppSidebar, SidebarNavSkeleton } from "@/components/layout/app-sidebar";
import { IdleTimeout } from "@/components/layout/idle-timeout";
import {
  NotificationsBell,
  NotificationsBellSkeleton,
} from "@/components/layout/notifications-bell";
import { SidebarCompany, SidebarCompanySkeleton } from "@/components/layout/sidebar-company";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { SidebarShell } from "@/components/layout/sidebar-shell";
import { Topbar } from "@/components/layout/topbar";
import { UserMenu, UserMenuSkeleton } from "@/components/layout/user-menu";
import { DemoDataBanner, isDemoCompanyName } from "@/components/shared/demo-data-banner";
import { SilentErrorBoundary } from "@/components/shared/silent-error-boundary";
import { SidebarInset } from "@/components/ui/sidebar";
import { HtmlLang, I18nProvider } from "@/i18n/client";
import { getI18nPayload } from "@/i18n/server";
import { sessionIdleTimeoutMs } from "@/lib/auth/security-policy";
import { getCurrentStaff } from "@/lib/auth/session";
import { StaffProvider } from "@/lib/auth/staff-context";
import { signOut } from "@/server/actions/auth";
import {
  markAllNotificationsRead,
  markNotificationRead,
} from "@/server/actions/notifications";
import { getNotificationsSummary } from "@/server/queries/notifications";
import { getCompanySettings } from "@/server/queries/settings";

/*
 * Authenticated app shell. Cache Components: the frame (sidebar chrome, topbar,
 * main) is static; everything that reads the session streams in behind its own
 * <Suspense>. The layout never awaits the session itself, and it is NOT an
 * authorization boundary — every page calls requireRole()/requireStaff().
 */

async function RoleAwareSidebarNav() {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  return <SidebarNav role={staff.role} />;
}

async function CompanyFooter() {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  const settings = await getCompanySettings();
  const name = settings?.companyName ?? null;
  return <SidebarCompany companyName={name} isDemo={isDemoCompanyName(name)} />;
}

async function DemoBanner() {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  const settings = await getCompanySettings();
  if (!settings || !isDemoCompanyName(settings.companyName)) return null;
  return <DemoDataBanner companyName={settings.companyName} />;
}

async function Bell() {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  const { items, unreadCount } = await getNotificationsSummary();
  return (
    <NotificationsBell
      items={items}
      unreadCount={unreadCount}
      markAllRead={markAllNotificationsRead}
      markRead={markNotificationRead}
    />
  );
}

async function AccountMenu() {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  return <UserMenu staff={staff} signOut={signOut} />;
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <StaffProvider staffPromise={getCurrentStaff()}>
      {/* Locale = profiles.locale → cookie → Accept-Language (docs/I18N.md). Not awaited:
          the frame stays static; translated parts stream in behind their boundaries. */}
      <I18nProvider value={getI18nPayload()}>
      <HtmlLang />
      <IdleTimeout timeoutMs={sessionIdleTimeoutMs()} />
      <SidebarShell>
        <AppSidebar
          nav={
            <Suspense fallback={<SidebarNavSkeleton />}>
              <RoleAwareSidebarNav />
            </Suspense>
          }
          footer={
            <SilentErrorBoundary fallback={<SidebarCompanySkeleton />}>
              <Suspense fallback={<SidebarCompanySkeleton />}>
                <CompanyFooter />
              </Suspense>
            </SilentErrorBoundary>
          }
        />
        <SidebarInset className="min-w-0 bg-background">
          <Topbar>
            <SilentErrorBoundary fallback={<NotificationsBellSkeleton />}>
              <Suspense fallback={<NotificationsBellSkeleton />}>
                <Bell />
              </Suspense>
            </SilentErrorBoundary>
            <Suspense fallback={<UserMenuSkeleton />}>
              <AccountMenu />
            </Suspense>
          </Topbar>
          <SilentErrorBoundary>
            <Suspense fallback={null}>
              <DemoBanner />
            </Suspense>
          </SilentErrorBoundary>
          <div id="main-content" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 md:px-6">
            {children}
          </div>
        </SidebarInset>
      </SidebarShell>
      </I18nProvider>
    </StaffProvider>
  );
}
