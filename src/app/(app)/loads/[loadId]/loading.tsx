import { CardSkeleton, ListSkeleton, PageHeaderSkeleton, StatCardSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy aria-label="Loading load">
      <PageHeaderSkeleton />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <CardSkeleton className="lg:col-span-2">
          <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        </CardSkeleton>
        <CardSkeleton>
          <ListSkeleton rows={3} />
        </CardSkeleton>
        <CardSkeleton className="lg:col-span-2">
          <ListSkeleton rows={4} />
        </CardSkeleton>
        <CardSkeleton>
          <ListSkeleton rows={4} />
        </CardSkeleton>
      </div>
    </div>
  );
}
