"use client";

import { useState, type ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type DriverTab = { value: string; label: string; content: ReactNode; badge?: ReactNode };

/**
 * Driver page tabs. Content is rendered on the server; switching only swaps
 * panels and mirrors the active tab into `?tab=` (shareable, survives refresh)
 * without a server round-trip.
 */
export function DriverTabs({ tabs, initial }: { tabs: DriverTab[]; initial: string }) {
  const [value, setValue] = useState(tabs.some((t) => t.value === initial) ? initial : tabs[0]!.value);

  function change(next: string) {
    setValue(next);
    const url = new URL(window.location.href);
    if (next === tabs[0]!.value) url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.toString());
  }

  return (
    <Tabs value={value} onValueChange={change} className="gap-4">
      <TabsList className="h-9 w-full justify-start overflow-x-auto sm:w-auto">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value} className="px-3">
            {t.label}
            {t.badge}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value}>
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
