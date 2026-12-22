"use client";

import { MessageSquare, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  deleteAiConversation,
  renameAiConversation,
} from "@/server/actions/ai";

import type { ConversationSummary } from "./types";

const dateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

/** Own conversations (RLS: owner only) with rename / delete (AI-CORE server actions). */
export function ConversationList({
  conversations,
  activeId,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
}) {
  const router = useRouter();
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  return (
    <nav
      aria-label="Your conversations"
      className="flex min-h-0 flex-col gap-2 rounded-xl border bg-card p-2"
      data-testid="assistant-conversations"
    >
      <h2 className="px-2 pt-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Your conversations
      </h2>
      {conversations.length === 0 ? (
        <p className="px-2 pb-2 text-sm text-muted-foreground">
          No conversations yet.
        </p>
      ) : (
        <ul className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">
          {conversations.map((c) => {
            const active = c.id === activeId;
            return (
              <li
                key={c.id}
                className={cn(
                  "group flex items-center rounded-md",
                  active ? "bg-muted" : "hover:bg-muted/60",
                )}
              >
                <Link
                  href={`/assistant?c=${c.id}`}
                  aria-current={active ? "page" : undefined}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <MessageSquare
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {dateFmt.format(new Date(c.updatedAt))}
                  </span>
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Actions for ${c.title}`}
                      className="mr-1 shrink-0"
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem
                      onSelect={() => {
                        setTitle(c.title);
                        setRenaming(c);
                      }}
                    >
                      <Pencil aria-hidden />
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setDeleting(c)}
                    >
                      <Trash2 aria-hidden />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={renaming !== null}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename conversation"
        confirmLabel="Save"
        onConfirm={async () => {
          if (!renaming) return;
          const next = title.trim();
          if (!next) {
            toast.error("Enter a title.");
            return false;
          }
          const r = await renameAiConversation({
            conversationId: renaming.id,
            title: next,
          });
          if (!r.ok) {
            toast.error(r.error.message);
            return false;
          }
          setRenaming(null);
          router.refresh();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conversation-title">Title</Label>
          <Input
            id="conversation-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title="Delete this conversation?"
        description={
          deleting
            ? `“${deleting.title}” and its messages are removed. This can't be undone.`
            : undefined
        }
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteAiConversation({ conversationId: deleting.id });
          if (!r.ok) {
            toast.error(r.error.message);
            return false;
          }
          const wasActive = deleting.id === activeId;
          setDeleting(null);
          if (wasActive) router.push("/assistant");
          else router.refresh();
        }}
      />
    </nav>
  );
}
