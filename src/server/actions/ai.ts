"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";

/**
 * AI assistant conversation housekeeping (own conversations only; RLS
 * `user_id = auth.uid()` for every role). These are the ONLY AI-related writes
 * outside the assistant turn itself, and they touch nothing but the caller's chats.
 */

const renameSchema = z.object({
  conversationId: z.uuid(),
  title: z.string().trim().min(1, "Enter a title.").max(200, "Keep the title under 200 characters."),
});

export async function renameAiConversation(input: { conversationId: string; title: string }): Promise<ActionResult> {
  const auth = await authorizeAction("ai.use");
  if (!auth.ok) return auth;
  const parsed = renameSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_conversations")
    .update({ title: parsed.data.title })
    .eq("id", parsed.data.conversationId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data || data.length === 0) return fail("NOT_FOUND", "Conversation not found.");
  revalidatePath("/assistant");
  return ok();
}

export async function deleteAiConversation(input: { conversationId: string }): Promise<ActionResult> {
  const auth = await authorizeAction("ai.use");
  if (!auth.ok) return auth;
  const parsed = z.object({ conversationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_conversations")
    .delete()
    .eq("id", parsed.data.conversationId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data || data.length === 0) return fail("NOT_FOUND", "Conversation not found.");
  revalidatePath("/assistant");
  return ok();
}
