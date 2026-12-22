import type { ToolChip } from "./sse";

/** View models for the /assistant page (serializable server → client props). */
export type ConversationSummary = {
  id: string;
  title: string;
  driverId: string | null;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: ToolChip[];
  stopReason: string | null;
  /** Set when the turn failed (REFUSAL, MAX_TOKENS, UPSTREAM, …). */
  errorCode: string | null;
  createdAt: string | null;
};

export type ActiveConversation = {
  id: string;
  title: string;
  driverId: string | null;
  messages: ChatMessage[];
};

export type DriverOption = { id: string; label: string; detail?: string | null; inactive?: boolean };

export type SuggestedPrompt = { id: string; label: string; prompt: string; needsDriver: boolean };

/**
 * The example questions of SPEC §12 (explain HOS, why a driver can't drive,
 * summarize logs, missing info, cycle recap, documents, operations, activity).
 */
export function suggestedPrompts(driver: { label: string; code?: string | null } | null): SuggestedPrompt[] {
  const who = driver ? (driver.code ? `${driver.label} (${driver.code})` : driver.label) : null;
  const driverPrompts: SuggestedPrompt[] = who
    ? [
        { id: "why-cant-drive", label: `Why can't ${driver!.code ?? driver!.label} drive right now?`, prompt: `Why can't ${who} drive right now? Explain which HOS limit applies.`, needsDriver: true },
        { id: "explain-hos", label: "Explain this driver's HOS calculation", prompt: `Explain the current HOS calculation for ${who}: drive time, 14-hour window, break and cycle.`, needsDriver: true },
        { id: "cycle-recap", label: "Explain the 70-hour cycle recap", prompt: `Explain the cycle recap for ${who}: hours used per day and when hours become available again.`, needsDriver: true },
        { id: "summarize-7d", label: "Summarize the last 7 days of logs", prompt: `Summarize ${who}'s duty-status logs and loads for the last 7 days.`, needsDriver: true },
      ]
    : [
        { id: "out-of-hours", label: "Which drivers can't drive right now, and why?", prompt: "Which drivers can't drive right now, and which HOS limit is stopping each of them?", needsDriver: false },
        { id: "explain-hos-generic", label: "Explain how the 11 and 14-hour limits are checked", prompt: "Explain how TruckPilot checks the 11-hour driving and 14-hour window limits, using one of our drivers as an example.", needsDriver: false },
      ];
  return [
    ...driverPrompts,
    { id: "missing-info", label: "What compliance info is missing?", prompt: "Which active drivers have missing or expiring compliance items (CDL, medical card, documents)?", needsDriver: false },
    { id: "documents", label: "Which documents need review?", prompt: "Which uploaded documents are pending review or expiring soon, and what did AI analysis find in them?", needsDriver: false },
    { id: "operations", label: "Fleet operations summary", prompt: "Give me an operations summary for today: drivers available, loads in transit and anything that needs attention.", needsDriver: false },
    { id: "activity", label: "Fleet activity, last 7 days", prompt: "Summarize fleet activity for the last 7 days: loads delivered, miles and HOS issues.", needsDriver: false },
  ];
}
