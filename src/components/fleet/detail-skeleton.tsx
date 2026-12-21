import { CardSkeleton, ListSkeleton, PageHeaderSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export function EquipmentDetailSkeleton() {
  return (
    <div aria-busy>
      <Skeleton className="mb-4 h-4 w-32" />
      <PageHeaderSkeleton />
      <div className="grid gap-4 lg:grid-cols-3">
        <CardSkeleton className="lg:col-span-2">
          <div className="grid grid-cols-2 gap-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
        </CardSkeleton>
        <CardSkeleton>
          <ListSkeleton rows={2} />
        </CardSkeleton>
        <CardSkeleton className="lg:col-span-3">
          <ListSkeleton rows={4} />
        </CardSkeleton>
      </div>
    </div>
  );
}
