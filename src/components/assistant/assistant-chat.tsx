"use client";

import { Bot, MessageSquarePlus, Send, Square, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import { LinkCombobox } from "@/components/documents/link-combobox";
import { HosDisclaimer } from "@/components/hos/hos-disclaimer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { AI_VERIFY_NOTE } from "./ai-status";
import { AiStatusNotice } from "./ai-status-notice";
import { ConversationList } from "./conversation-list";
import { MarkdownView } from "./markdown-view";
import type { TurnState } from "./sse";
import { ToolChips } from "./tool-chips";
import type { ActiveConversation, ChatMessage, ConversationSummary, DriverOption } from "./types";
import { suggestedPrompts } from "./types";
import { useAssistantStream } from "./use-assistant-stream";

const MAX_MESSAGE = 4000;

function StopReasonNotice({ stopReason, errorCode }: { stopReason: string | null; errorCode: string | null }) {
  const code = errorCode ?? (stopReason === "refusal" ? "REFUSAL" : stopReason === "max_tokens" ? "MAX_TOKENS" : null);
  return code ? <AiStatusNotice code={code} compact /> : null;
}

function AssistantBubble({
  text,
  tools,
  streaming,
  footer,
}: {
  text: string;
  tools: TurnState["tools"];
  streaming?: boolean;
  footer?: ReactNode;
}) {
  return (
    <div className="flex gap-3" data-testid="assistant-message" data-role="assistant">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
        <Bot className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <span className="sr-only">Assistant:</span>
        <ToolChips tools={tools} />
        {text ? <MarkdownView text={text} /> : streaming ? <p className="text-sm text-muted-foreground">Thinking…</p> : null}
        {footer}
      </div>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end gap-3" data-testid="assistant-message" data-role="user">
      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
        <span className="sr-only">You:</span>
        {text}
      </div>
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted" aria-hidden>
        <User className="size-4" />
      </span>
    </div>
  );
}

const VerifyNote = () => (
  <p className="text-xs text-muted-foreground" data-testid="ai-verify-note">
    {AI_VERIFY_NOTE}
  </p>
);

/**
 * /assistant chat: conversation list, driver context picker, suggested prompts
 * (SPEC §12), streaming Markdown answers with tool-call chips, and a clear
 * notice for every SSE error code. Keyboard: Enter sends, Shift+Enter adds a
 * line, Escape stops a running answer.
 */
export function AssistantChat({
  availability,
  conversations,
  conversation,
  drivers,
  initialDriverId,
}: {
  availability: { configured: boolean; enabled: boolean };
  conversations: ConversationSummary[];
  conversation: ActiveConversation | null;
  drivers: DriverOption[];
  initialDriverId: string | null;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(conversation?.messages ?? []);
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [driverId, setDriverId] = useState<string | null>(conversation?.driverId ?? initialDriverId);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const conversationId = conversation?.id ?? null;

  const { turn, send, cancel, streaming } = useAssistantStream({
    onFinished: (t) => {
      if (t.status === "error" && !t.text) return; // keep the question in the composer area via the notice
      if (t.conversationId && t.conversationId !== conversationId) {
        router.replace(`/assistant?c=${t.conversationId}`, { scroll: false });
        return;
      }
      router.refresh(); // conversation list order / titles
    },
  });

  const blocked = !availability.configured ? "NOT_CONFIGURED" : !availability.enabled ? "DISABLED" : null;
  const driver = useMemo(() => drivers.find((d) => d.id === driverId) ?? null, [drivers, driverId]);
  const prompts = useMemo(() => suggestedPrompts(driver ? { label: driver.label, code: driver.detail } : null), [driver]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, turn?.text, turn?.tools.length, pendingUser]);

  async function submit(text: string) {
    const message = text.trim();
    if (!message || streaming || blocked) return;
    setPendingUser(message);
    setDraft("");
    const result = await send({ message, conversationId, driverId });
    if (result.conversationId === conversationId && (result.text || result.status === "done")) {
      // Same conversation: keep the exchange locally (the server has persisted it).
      setMessages((prev) => [
        ...prev,
        { id: `local-u-${prev.length}`, role: "user", text: message, tools: [], stopReason: null, errorCode: null, createdAt: null },
        {
          id: result.messageId ?? `local-a-${prev.length}`,
          role: "assistant",
          text: result.text,
          tools: result.tools,
          stopReason: result.stopReason,
          errorCode: result.error?.code ?? null,
          createdAt: null,
        },
      ]);
      setPendingUser(null);
    } else if (result.status === "error" && !result.text) {
      setDraft(message); // let the user retry without retyping
      setPendingUser(null);
    }
    inputRef.current?.focus();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit(draft);
    } else if (e.key === "Escape" && streaming) {
      e.preventDefault();
      cancel();
    }
  }

  const showTurn = turn && (turn.status === "streaming" || pendingUser !== null || turn.status === "error");
  const empty = messages.length === 0 && !showTurn;

  return (
    <div className="grid min-h-[70vh] gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <ConversationList conversations={conversations} activeId={conversationId} />

      <section aria-label="Assistant chat" className="flex min-h-0 flex-col rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1 sm:w-80">
            <Label htmlFor="assistant-driver">Driver context</Label>
            <LinkCombobox
              id="assistant-driver"
              value={driverId}
              onChange={setDriverId}
              options={drivers}
              placeholder="All drivers (no driver selected)"
              searchPlaceholder="Search drivers…"
              emptyLabel="No drivers found"
              disabled={streaming}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => router.push(driverId ? `/assistant?driver=${driverId}` : "/assistant")}
            disabled={streaming || (!conversationId && empty)}
          >
            <MessageSquarePlus aria-hidden />
            New conversation
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <HosDisclaimer compact />
          {blocked ? <AiStatusNotice code={blocked} /> : null}

          <div role="log" aria-live="polite" aria-busy={streaming} aria-label="Conversation" className="flex flex-col gap-5">
            {messages.map((m) =>
              m.role === "user" ? (
                <UserBubble key={m.id} text={m.text} />
              ) : (
                <AssistantBubble
                  key={m.id}
                  text={m.text}
                  tools={m.tools}
                  footer={
                    <>
                      <StopReasonNotice stopReason={m.stopReason} errorCode={m.errorCode} />
                      {m.text ? <VerifyNote /> : null}
                    </>
                  }
                />
              ),
            )}
            {showTurn ? (
              <>
                {pendingUser ? <UserBubble text={pendingUser} /> : null}
                <AssistantBubble
                  text={turn.text}
                  tools={turn.tools}
                  streaming={turn.status === "streaming"}
                  footer={
                    <>
                      {turn.status === "error" && turn.error ? (
                        <AiStatusNotice
                          code={turn.error.code}
                          detail={turn.error.message}
                          onRetry={pendingUser ? () => void submit(pendingUser) : undefined}
                        />
                      ) : null}
                      {turn.text && turn.status !== "streaming" ? <VerifyNote /> : null}
                    </>
                  }
                />
              </>
            ) : null}
          </div>

          {empty ? (
            <div className="flex flex-col gap-3" data-testid="assistant-suggestions">
              <p className="text-sm text-muted-foreground">
                Ask about hours of service, loads, documents or compliance. Answers use TruckPilot&apos;s own data and HOS
                engine; the assistant can&apos;t change logs, reset hours or approve anything.
              </p>
              <ul className="grid gap-2 sm:grid-cols-2" aria-label="Suggested questions">
                {prompts.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={Boolean(blocked) || streaming}
                      onClick={() => void submit(p.prompt)}
                    >
                      {p.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div ref={endRef} />
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-2 border-t p-3">
          <Label htmlFor="assistant-input" className="sr-only">
            Message the assistant
          </Label>
          <Textarea
            id="assistant-input"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_MESSAGE))}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={MAX_MESSAGE}
            placeholder={blocked ? "The AI assistant is unavailable" : driver ? `Ask about ${driver.label}…` : "Ask about drivers, HOS, loads or documents…"}
            disabled={Boolean(blocked)}
            className="max-h-48 resize-none"
            aria-describedby="assistant-input-hint"
          />
          <div className="flex items-center justify-between gap-2">
            <p id="assistant-input-hint" className={cn("text-xs text-muted-foreground")}>
              Enter to send · Shift+Enter for a new line{streaming ? " · Esc to stop" : ""}
            </p>
            {streaming ? (
              <Button type="button" size="sm" variant="outline" onClick={cancel}>
                <Square aria-hidden />
                Stop
              </Button>
            ) : (
              <Button type="submit" size="sm" disabled={Boolean(blocked) || !draft.trim()}>
                <Send aria-hidden />
                Send
              </Button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
