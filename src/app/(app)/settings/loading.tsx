import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading settings">
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="grid gap-4 xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] xl:gap-8">
          <div className="space-y-2">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-56" />
          </div>
          <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
