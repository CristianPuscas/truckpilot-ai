import {
  CardSkeleton,
  ChartSkeleton,
  ListSkeleton,
  PageHeaderSkeleton,
  StatGridSkeleton,
  TableSkeleton,
} from "@/components/shared/skeletons";

export default function DashboardLoading() {
  return (
    <div aria-busy aria-label="Loading dashboard">
      <PageHeaderSkeleton />
      <div className="flex flex-col gap-4">
        <StatGridSkeleton />
        <div className="grid gap-4 lg:grid-cols-3">
          <CardSkeleton className="lg:col-span-2">
            <ChartSkeleton height={290} />
          </CardSkeleton>
          <CardSkeleton>
            <ListSkeleton rows={5} />
          </CardSkeleton>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <TableSkeleton rows={6} columns={5} className="lg:col-span-2" />
          <CardSkeleton>
            <ListSkeleton rows={4} />
          </CardSkeleton>
        </div>
      </div>
    </div>
  );
}
