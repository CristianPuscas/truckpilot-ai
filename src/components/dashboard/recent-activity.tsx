import {
  ArrowRightLeft,
  CircleDot,
  FilePlus2,
  FileSignature,
  History,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { getT } from "@/i18n/server";

export type ActivityView = {
  id: string;
  kind: string;
  title: string;
  actorName: string | null;
  linkPath: string | null;
  /** Pre-formatted relative + absolute time (home-terminal timezone). */
  relative: string;
  absolute: string;
};

const KIND_ICONS: Array<[RegExp, LucideIcon, string]> = [
  [/load/, ArrowRightLeft, "bg-violet-50 text-violet-600"],
  [/duty|hos|event/, CircleDot, "bg-green-50 text-green-600"],
  [/document/, FilePlus2, "bg-sky-50 text-sky-600"],
  [/violation/, ShieldAlert, "bg-red-50 text-red-600"],
  [/correction/, FileSignature, "bg-amber-50 text-amber-600"],
];

function iconFor(kind: string): [LucideIcon, string] {
  const hit = KIND_ICONS.find(([re]) => re.test(kind));
  return hit ? [hit[1], hit[2]] : [History, "bg-slate-100 text-slate-600"];
}

/** Latest rows of `v_recent_activity` (§4.4). */
export async function RecentActivity({ items }: { items: ActivityView[] }) {
  if (items.length === 0) {
    const t = await getT("dashboard");
    return (
      <EmptyState
        icon={History}
        title={t("recentActivity.emptyTitle")}
        description={t("recentActivity.emptyDescription")}
      />
    );
  }

  return (
    <ol className="relative -my-1">
      {items.map((item, i) => {
        const [Icon, tone] = iconFor(item.kind);
        const title = item.linkPath ? (
          <Link href={item.linkPath} className="hover:underline">
            {item.title}
          </Link>
        ) : (
          item.title
        );
        return (
          <li key={item.id} className="relative flex gap-3 py-2">
            {i < items.length - 1 ? (
              <span aria-hidden className="absolute top-9 bottom-0 left-[13px] w-px bg-border" />
            ) : null}
            <span className={`relative flex size-7 shrink-0 items-center justify-center rounded-md ${tone}`}>
              <Icon className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] leading-snug text-foreground">{title}</p>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                <time title={item.absolute}>{item.relative}</time>
                {item.actorName ? ` · ${item.actorName}` : null}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
