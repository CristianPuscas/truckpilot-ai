"use client";

import { MoreHorizontal, ShieldAlert, UserCheck, UserCog, UserX, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import { setUserActive } from "@/server/actions/users";

import { ChangeRoleDialog } from "./change-role-dialog";

export type UserRow = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: AppRole;
  isActive: boolean;
  /** Pre-formatted on the server (company timezone). */
  lastSignInLabel: string | null;
  createdLabel: string;
};

type Pending =
  | { kind: "role"; user: UserRow }
  | { kind: "deactivate"; user: UserRow }
  | { kind: "reactivate"; user: UserRow }
  | null;

/** Actions stay visible at the right edge even when the table scrolls horizontally. */
const STICKY_ACTIONS = "sticky right-0 z-10 border-l bg-card";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
}

export function UsersTable({
  users,
  currentUserId,
  activeAdminCount,
}: {
  users: UserRow[];
  currentUserId: string;
  activeAdminCount: number;
}) {
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<Pending>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        ROLE_LABELS[u.role].toLowerCase().includes(q),
    );
  }, [users, query]);

  async function runSetActive(user: UserRow, active: boolean) {
    const result = await setUserActive({ userId: user.id, active });
    if (!result.ok) {
      toast.error(result.error.message);
      return false;
    }
    toast.success(active ? `${user.fullName} was reactivated` : `${user.fullName} was deactivated`, {
      description: active ? "They can sign in again." : "Their sessions were revoked and data access removed.",
    });
    return true;
  }

  return (
    <div className="rounded-lg border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email or role…"
          aria-label="Search users"
          className="sm:max-w-xs"
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {users.filter((u) => u.isActive).length} active · {users.length} total
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title={users.length === 0 ? "No users yet" : "No users match your search"}
          description={users.length === 0 ? "Add your first staff member." : "Try a different name or email."}
          action={
            users.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              {/* Lower-priority columns give way first so the table fits without scrolling. */}
              <TableHead className="hidden xl:table-cell">Last sign-in</TableHead>
              <TableHead className="hidden 2xl:table-cell">Added</TableHead>
              <TableHead className={cn("w-12 pr-4", STICKY_ACTIONS)}>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((user) => {
              const isSelf = user.id === currentUserId;
              const isLastAdmin = user.role === "admin" && user.isActive && activeAdminCount <= 1;
              return (
                <TableRow key={user.id} className={cn("group/row", !user.isActive && "text-muted-foreground")}>
                  <TableCell className="pl-4">
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                          user.isActive ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {initials(user.fullName)}
                      </span>
                      <div className="max-w-[12rem] min-w-0 xl:max-w-[13rem] 2xl:max-w-[22rem]">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-foreground" title={user.fullName}>
                            {user.fullName}
                          </span>
                          {isSelf ? (
                            <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                              You
                            </Badge>
                          ) : null}
                        </div>
                        <div className="truncate text-xs text-muted-foreground" title={user.email}>
                          {user.email}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge domain="role" value={user.role} />
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      domain="employment"
                      value={user.isActive ? "active" : "inactive"}
                      label={user.isActive ? "Active" : "Deactivated"}
                    />
                  </TableCell>
                  <TableCell className="hidden text-sm tabular-nums xl:table-cell">
                    {user.lastSignInLabel ?? <span className="text-muted-foreground">Never</span>}
                  </TableCell>
                  <TableCell className="hidden text-sm tabular-nums 2xl:table-cell">{user.createdLabel}</TableCell>
                  <TableCell
                    className={cn(
                      "pr-4 text-right",
                      STICKY_ACTIONS,
                      // Match the row's hover/open tint (bg-muted/50 over the card) on the opaque sticky cell.
                      "group-hover/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] group-has-aria-expanded/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]",
                    )}
                  >
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.fullName}`}>
                          <MoreHorizontal aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuLabel className="truncate">{user.fullName}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={isSelf || !user.isActive || isLastAdmin}
                          onSelect={() => setPending({ kind: "role", user })}
                        >
                          <UserCog aria-hidden />
                          Change role
                        </DropdownMenuItem>
                        {user.isActive ? (
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={isSelf || isLastAdmin}
                            onSelect={() => setPending({ kind: "deactivate", user })}
                          >
                            <UserX aria-hidden />
                            Deactivate
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => setPending({ kind: "reactivate", user })}>
                            <UserCheck aria-hidden />
                            Reactivate
                          </DropdownMenuItem>
                        )}
                        {isSelf || isLastAdmin ? (
                          <>
                            <DropdownMenuSeparator />
                            <p className="flex gap-2 px-2 py-1.5 text-xs text-muted-foreground">
                              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                              {isSelf
                                ? "You can't change your own role or deactivate yourself."
                                : "The last active admin can't be demoted or deactivated."}
                            </p>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <ChangeRoleDialog
        user={pending?.kind === "role" ? pending.user : null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      />
      <ConfirmDialog
        open={pending?.kind === "deactivate"}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        destructive
        title={pending?.kind === "deactivate" ? `Deactivate ${pending.user.fullName}?` : "Deactivate user?"}
        description="They are signed out everywhere, can no longer sign in, and lose access to all data immediately. Their history stays in the audit log. You can reactivate them later."
        confirmLabel="Deactivate"
        onConfirm={async () => (pending?.kind === "deactivate" ? runSetActive(pending.user, false) : false)}
      />
      <ConfirmDialog
        open={pending?.kind === "reactivate"}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={pending?.kind === "reactivate" ? `Reactivate ${pending.user.fullName}?` : "Reactivate user?"}
        description="They can sign in again with their existing password and regain access for their role."
        confirmLabel="Reactivate"
        onConfirm={async () => (pending?.kind === "reactivate" ? runSetActive(pending.user, true) : false)}
      />
    </div>
  );
}
