import { Compass } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <EmptyState
      variant="card"
      icon={Compass}
      title="Page not found"
      description="The page or record you're looking for doesn't exist, or it was removed."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      }
      className="mt-6"
    />
  );
}
