import { Suspense, type ReactNode } from "react";

import { AccessDeniedNotice } from "@/components/shared/access-denied-notice";
import { PageHeader } from "@/components/shared/page-header";
import { SectionErrorBoundary } from "@/components/shared/section-error-boundary";
import {
  CardSkeleton,
  ChartSkeleton,
  ListSkeleton,
  PageHeaderSkeleton,
  StatGridSkeleton,
  TableSkeleton,
} from "@/components/shared/skeletons";
import { getT, metadataTitle } from "@/i18n/server";
import { msgToken, type MessageKey } from "@/i18n/translator";
import type { DashboardScope } from "@/server/queries/dashboard";

import {
  DriverStatusSection,
  DriversNowSection,
  FleetActivitySection,
  HosAlertsSection,
  ImportantNotificationsSection,
  RecentActivitySection,
  ScopeControl,
  StatsSection,
  TimezoneNote,
} from "./_sections";

export const generateMetadata = metadataTitle("dashboard", "meta.title");

function Section({
  name,
  fallback,
  children,
}: {
  /** dashboard `sections.<name>`: named in the error state if the widget fails. */
  name: MessageKey<"dashboard"> & `sections.${string}`;
  fallback: ReactNode;
  children: ReactNode;
}) {
  return (
    <SectionErrorBoundary section={msgToken("dashboard", name)}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </SectionErrorBoundary>
  );
}

async function DashboardHeader() {
  const t = await getT("dashboard");
  return (
    <PageHeader
      title={t("title")}
      description={
        <Suspense fallback={t("subtitle")}>
          {t("subtitle")} · <TimezoneNote />
        </Suspense>
      }
      actions={
        <Suspense fallback={null}>
          <ScopeControl />
        </Suspense>
      }
    />
  );
}

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const scope: Promise<DashboardScope> = searchParams.then((sp) =>
    sp.scope === "mine" ? "mine" : "all",
  );

  return (
    <>
      <Suspense fallback={null}>
        <AccessDeniedNotice />
      </Suspense>
      <Suspense fallback={<PageHeaderSkeleton />}>
        <DashboardHeader />
      </Suspense>

      <div className="flex flex-col gap-4">
        <Section name="sections.stats" fallback={<StatGridSkeleton />}>
          <StatsSection scope={scope} />
        </Section>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Section
              name="sections.fleetActivity"
              fallback={
                <CardSkeleton className="h-full">
                  <ChartSkeleton height={290} />
                </CardSkeleton>
              }
            >
              <FleetActivitySection scope={scope} />
            </Section>
          </div>
          <Section
            name="sections.driverStatus"
            fallback={
              <CardSkeleton className="h-full">
                <ListSkeleton rows={5} />
              </CardSkeleton>
            }
          >
            <DriverStatusSection scope={scope} />
          </Section>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Section
              name="sections.drivers"
              fallback={<TableSkeleton rows={6} columns={5} className="h-full" />}
            >
              <DriversNowSection scope={scope} />
            </Section>
          </div>
          <Section
            name="sections.hosAlerts"
            fallback={
              <CardSkeleton className="h-full">
                <ListSkeleton rows={4} />
              </CardSkeleton>
            }
          >
            <HosAlertsSection scope={scope} />
          </Section>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Section
              name="sections.recentActivity"
              fallback={
                <CardSkeleton className="h-full">
                  <ListSkeleton rows={6} />
                </CardSkeleton>
              }
            >
              <RecentActivitySection />
            </Section>
          </div>
          <Section
            name="sections.notifications"
            fallback={
              <CardSkeleton className="h-full">
                <ListSkeleton rows={4} />
              </CardSkeleton>
            }
          >
            <ImportantNotificationsSection />
          </Section>
        </div>
      </div>
    </>
  );
}
