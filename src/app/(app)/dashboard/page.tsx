import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

import { AccessDeniedNotice } from "@/components/shared/access-denied-notice";
import { PageHeader } from "@/components/shared/page-header";
import { SectionErrorBoundary } from "@/components/shared/section-error-boundary";
import {
  CardSkeleton,
  ChartSkeleton,
  ListSkeleton,
  StatGridSkeleton,
  TableSkeleton,
} from "@/components/shared/skeletons";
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

export const metadata: Metadata = { title: "Dashboard" };

function Section({
  name,
  fallback,
  children,
}: {
  name: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  return (
    <SectionErrorBoundary section={name}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </SectionErrorBoundary>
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
      <PageHeader
        title="Dashboard"
        description={
          <Suspense fallback="Live fleet, load and compliance overview">
            Live fleet, load and compliance overview · <TimezoneNote />
          </Suspense>
        }
        actions={
          <Suspense fallback={null}>
            <ScopeControl />
          </Suspense>
        }
      />

      <div className="flex flex-col gap-4">
        <Section name="fleet statistics" fallback={<StatGridSkeleton />}>
          <StatsSection scope={scope} />
        </Section>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Section
              name="fleet activity"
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
            name="driver status"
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
              name="drivers"
              fallback={<TableSkeleton rows={6} columns={5} className="h-full" />}
            >
              <DriversNowSection scope={scope} />
            </Section>
          </div>
          <Section
            name="HOS alerts"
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
              name="recent activity"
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
            name="notifications"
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
