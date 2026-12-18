import { ShieldX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <EmptyState
      variant="card"
      icon={ShieldX}
      title="You don't have access to this page"
      description="Your role doesn't include this module. If you need access, ask an administrator to review your role."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      }
      className="mt-6"
    />
  );
}
