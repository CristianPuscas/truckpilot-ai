"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/i18n/client";
import { statusLabel } from "@/i18n/status";
import { APP_ROLES, type AppRole } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import { changeUserRole } from "@/server/actions/users";

type Target = { id: string; fullName: string; role: AppRole };

export function ChangeRoleDialog({
  user,
  onOpenChange,
}: {
  user: Target | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {user ? <ChangeRoleForm key={user.id} user={user} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ChangeRoleForm({ user, onDone }: { user: Target; onDone: () => void }) {
  const [role, setRole] = useState<AppRole>(user.role);
  const [pending, startTransition] = useTransition();
  const t = useT("settings");
  const common = useT("common");

  function save() {
    startTransition(async () => {
      const result = await changeUserRole({ userId: user.id, role });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(t("roleDialog.changed", { name: user.fullName, role: statusLabel(common, "role", role) }));
      onDone();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("users.changeRole")}</DialogTitle>
        <DialogDescription>{t("roleDialog.description", { name: user.fullName })}</DialogDescription>
      </DialogHeader>
      <div role="radiogroup" aria-label={t("users.columns.role")} className="grid gap-2">
        {APP_ROLES.map((r) => {
          const selected = r === role;
          return (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setRole(r)}
              className={cn(
                "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                selected ? "border-primary/40 bg-accent/60" : "hover:bg-muted",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                  selected ? "border-primary" : "border-input",
                )}
              >
                {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
              </span>
              <span>
                <span className="block text-sm font-medium text-foreground">
                  {statusLabel(common, "role", r)}
                  {r === user.role ? (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{t("roleDialog.current")}</span>
                  ) : null}
                </span>
                <span className="block text-xs text-muted-foreground">{common(`roles.${r}.description`)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          {common("actions.cancel")}
        </Button>
        <Button type="button" onClick={save} disabled={pending || role === user.role}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t("roleDialog.save")}
        </Button>
      </DialogFooter>
    </>
  );
}
