import { CardSkeleton, PageHeaderSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy aria-label="Loading driver">
      <PageHeaderSkeleton />
      <div className="mb-4 flex gap-2" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-24" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <CardSkeleton className="h-64 lg:col-span-2" />
        <CardSkeleton className="h-64" />
        <CardSkeleton className="h-40 lg:col-span-2" />
        <CardSkeleton className="h-40" />
      </div>
    </div>
  );
}
