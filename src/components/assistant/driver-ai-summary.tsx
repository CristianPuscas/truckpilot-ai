"use client";

import { Loader2, MessageSquareText, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { AI_VERIFY_NOTE } from "./ai-status";
import { AiStatusNotice } from "./ai-status-notice";
import { MarkdownView } from "./markdown-view";
import { ToolChips } from "./tool-chips";
import { useAssistantStream } from "./use-assistant-stream";

export function summaryPrompt(driverLabel: string): string {
  return (
    `Summarize the last 7 days for driver ${driverLabel}: duty-status totals per day, driving hours, ` +
    "HOS violations or warnings, cycle hours used and available, and loads worked. Use only tool results; " +
    "quote HOS numbers exactly as the engine returns them and state the timezone."
  );
}

/**
 * Driver page: "Summarize last 7 days". Runs one assistant turn through
 * POST /api/assistant (the same read-only tools and HOS engine). The summary is
 * shown here labelled as AI-generated; it is not saved to the driver record.
 */
export function DriverAiSummary({
  driverId,
  driverLabel,
  availability,
}: {
  driverId: string;
  driverLabel: string;
  availability: { configured: boolean; enabled: boolean };
}) {
  const { turn, send, cancel, reset, streaming } = useAssistantStream();
  const [blocked, setBlocked] = useState<string | null>(null);
  const open = blocked !== null || turn !== null;

  function run() {
    const code = !availability.configured ? "NOT_CONFIGURED" : !availability.enabled ? "DISABLED" : null;
    setBlocked(code);
    if (code) return;
    void send({ message: summaryPrompt(driverLabel), driverId });
  }

  return (
    <section aria-label="AI summary" className="mb-4 flex flex-col gap-3" data-testid="driver-ai-summary">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={run} disabled={streaming} aria-busy={streaming}>
          {streaming ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          {streaming ? "Summarizing…" : "Summarize last 7 days"}
        </Button>
        {streaming ? (
          <Button type="button" variant="ghost" size="sm" onClick={cancel}>
            Stop
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="relative rounded-xl border bg-card p-4" role="region" aria-live="polite" aria-label="AI summary of the last 7 days">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-2 right-2"
            aria-label="Close summary"
            onClick={() => {
              reset();
              setBlocked(null);
            }}
          >
            <X />
          </Button>
          <h2 className="mb-2 flex items-center gap-1.5 pr-8 text-sm font-medium">
            <Sparkles className="size-4 text-primary" aria-hidden />
            Last 7 days — AI summary
          </h2>
          {blocked ? (
            <AiStatusNotice code={blocked} />
          ) : turn ? (
            <div className="flex flex-col gap-3">
              <ToolChips tools={turn.tools} />
              {turn.text ? (
                <MarkdownView text={turn.text} />
              ) : turn.status === "streaming" ? (
                <p className="text-sm text-muted-foreground">Gathering logs and HOS results…</p>
              ) : null}
              {turn.status === "error" && turn.error ? (
                <AiStatusNotice code={turn.error.code} detail={turn.error.message} onRetry={run} />
              ) : null}
              {turn.text && turn.status !== "streaming" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <p className="text-xs font-medium text-muted-foreground" data-testid="ai-verify-note">
                    {AI_VERIFY_NOTE} Not saved to the driver record.
                  </p>
                  {turn.conversationId ? (
                    <Button asChild variant="link" size="sm" className="h-auto p-0">
                      <Link href={`/assistant?c=${turn.conversationId}`}>
                        <MessageSquareText aria-hidden />
                        Continue in assistant
                      </Link>
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
