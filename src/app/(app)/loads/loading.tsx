import { PageHeaderSkeleton, TableSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy aria-label="Loading loads">
      <PageHeaderSkeleton />
      <div className="mb-3 flex flex-wrap gap-1.5" aria-hidden>
        {Array.from({ length: 9 }, (_, i) => (
          <Skeleton key={i} className="h-7 w-24 rounded-full" />
        ))}
      </div>
      <div className="mb-3 flex flex-wrap gap-2" aria-hidden>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="ml-auto h-8 w-80" />
      </div>
      <TableSkeleton rows={10} columns={9} />
    </div>
  );
}
