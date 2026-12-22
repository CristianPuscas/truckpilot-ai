import type { Metadata } from "next";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import type { ActiveConversation, ConversationSummary, DriverOption } from "@/components/assistant/types";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getAiConversation, getAiStatus, listAiConversations } from "@/server/queries/ai";

export const metadata: Metadata = { title: "AI Assistant" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function driverOptions(): Promise<DriverOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("drivers")
    .select("id, full_name, driver_code, employment_status")
    .neq("employment_status", "terminated")
    .order("full_name")
    .limit(500);
  if (error) throw new Error(`assistant driver options: ${error.code ?? ""} ${error.message}`);
  return (data ?? []).map((d) => ({
    id: d.id,
    label: d.full_name,
    detail: d.driver_code,
    inactive: d.employment_status !== "active",
  }));
}

export default async function AssistantPage({ searchParams }: PageProps<"/assistant">) {
  await requireRole(rolesForRoute("/assistant"));
  const sp = await searchParams;
  const conversationParam = typeof sp.c === "string" && UUID.test(sp.c) ? sp.c : null;
  const driverParam = typeof sp.driver === "string" && UUID.test(sp.driver) ? sp.driver : null;

  const [availability, list, active, drivers] = await Promise.all([
    getAiStatus(),
    listAiConversations(),
    conversationParam ? getAiConversation(conversationParam) : Promise.resolve(null),
    driverOptions(),
  ]);

  const conversations: ConversationSummary[] = list.map((c) => ({
    id: c.id,
    title: c.title,
    driverId: c.driverId,
    updatedAt: c.updatedAt,
  }));
  const conversation: ActiveConversation | null = active
    ? {
        id: active.conversation.id,
        title: active.conversation.title,
        driverId: active.conversation.driverId,
        messages: active.messages.map((m) => ({
          id: String(m.id),
          role: m.role,
          text: m.text,
          tools: m.tools.map((t) => ({ name: t.name, label: t.label, status: t.ok ? ("done" as const) : ("error" as const) })),
          stopReason: m.stopReason,
          errorCode: m.errorCode,
          createdAt: m.createdAt,
        })),
      }
    : null;
  const initialDriverId = driverParam && drivers.some((d) => d.id === driverParam) ? driverParam : null;

  return (
    <>
      <PageHeader
        title={conversation ? conversation.title : "AI Assistant"}
        description="Answers come from TruckPilot's own data and HOS engine (read-only). The assistant never edits logs, resets hours or approves changes."
      />
      <AssistantChat
        key={conversation?.id ?? `new-${initialDriverId ?? ""}`}
        availability={availability}
        conversations={conversations}
        conversation={conversation}
        drivers={drivers}
        initialDriverId={initialDriverId}
      />
    </>
  );
}
