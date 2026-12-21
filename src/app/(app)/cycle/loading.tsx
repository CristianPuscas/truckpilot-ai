import { PageHeaderSkeleton, StatCardSkeleton, TableSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy aria-label="Loading cycle calculator">
      <PageHeaderSkeleton />
      <Skeleton className="mb-4 h-10 w-full" />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden>
        {Array.from({ length: 4 }, (_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-3" aria-hidden>
        <div className="xl:col-span-2">
          <TableSkeleton rows={16} columns={8} />
        </div>
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}
