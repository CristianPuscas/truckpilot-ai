import { ArrowRight, CalendarRange, Clock } from "lucide-react";
import Link from "next/link";

import { HosClocks } from "@/components/hos/hos-clocks";
import { HosDisclaimer, TimezoneNote } from "@/components/hos/hos-disclaimer";
import { cycleLabel } from "@/components/hos/hos-format";
import type { DriverHos } from "@/components/hos/types";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatInTz, timeZoneAbbreviation } from "@/domain/format";

/** Driver page → HOS tab: compact engine clocks and links to the full HOS views. */
export function DriverHosTab({ data }: { data: DriverHos }) {
  const { driver, result, config, now, events } = data;
  const tz = driver.timezone;
  const links = (
    <div className="flex flex-wrap gap-2">
      <Button asChild size="sm">
        <Link href={`/hos/${driver.id}`}>
          Open HOS log
          <ArrowRight aria-hidden />
        </Link>
      </Button>
      <Button asChild size="sm" variant="outline">
        <Link href={`/cycle?driver=${driver.id}`}>
          <CalendarRange aria-hidden />
          Cycle calculator
        </Link>
      </Button>
    </div>
  );

  if (events.length === 0) {
    return (
      <EmptyState
        variant="card"
        icon={Clock}
        title="No duty-status events on record"
        description="This driver has no effective duty events in the last 9 days, so no HOS clocks are shown. Events come from manual entry by Admin/Safety, ELD imports and approved corrections."
        action={links}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="driver-hos-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {result.currentStatus ? <StatusBadge domain="duty" value={result.currentStatus} /> : null}
          <StatusBadge domain="hosAlert" value={result.alertLevel} />
          <span className="text-muted-foreground">{result.explain.headline}</span>
        </div>
        {links}
      </div>
      <HosClocks result={result} config={config} timeZone={tz} variant="compact" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TimezoneNote timeZone={tz} abbreviation={timeZoneAbbreviation(now, tz)} source="driver home-terminal timezone" />
        <span className="text-xs text-muted-foreground">
          {cycleLabel(config.cycle)} · calculated {formatInTz(result.asOf, tz, "short")}
          {result.violations.length ? ` · ${result.violations.length} violation(s) in the last 8 days` : ""}
        </span>
      </div>
      <HosDisclaimer compact />
    </div>
  );
}
