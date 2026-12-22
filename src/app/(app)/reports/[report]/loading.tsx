import { ChartSkeleton, PageHeaderSkeleton, TableSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy aria-label="Loading report" className="flex flex-col gap-4">
      <PageHeaderSkeleton />
      <Skeleton className="h-16 rounded-xl" aria-hidden />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>
      <ChartSkeleton />
      <TableSkeleton rows={8} columns={7} />
    </div>
  );
}
