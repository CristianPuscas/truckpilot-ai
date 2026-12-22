import { ListSkeleton, PageHeaderSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <>
      <PageHeaderSkeleton />
      <div className="grid min-h-[70vh] gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="rounded-xl border p-2">
          <ListSkeleton />
        </div>
        <div className="flex flex-col gap-4 rounded-xl border p-4">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-10 w-full" />
          <div className="grid gap-2 sm:grid-cols-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
          <Skeleton className="mt-auto h-20 w-full" />
        </div>
      </div>
    </>
  );
}
