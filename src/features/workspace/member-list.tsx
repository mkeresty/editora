"use client";

import { ChevronDownIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldError } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { isInviteRole, type InviteRole } from "@/lib/workspaces/access";
import type { MemberSummary } from "@/lib/workspaces/members";
import {
  changeMemberRoleAction,
  listMembersAction,
  removeMemberAction,
} from "./member-actions";

type Roster = Awaited<ReturnType<typeof listMembersAction>>;

export function MemberList({ workspaceId }: { workspaceId: string }) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [removal, setRemoval] = useState<MemberSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listMembersAction(workspaceId)
      .then((list) => {
        if (!cancelled) setRoster(list);
      })
      .catch(() => {
        if (!cancelled)
          setRoster({ ok: false, error: "Could not load members. Try refreshing." });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, refresh]);

  async function changeAccess(member: MemberSummary, role: InviteRole | null) {
    if (!roster?.ok || pending) return;
    setPending(member.id);
    try {
      const result = role
        ? await changeMemberRoleAction(workspaceId, member.id, role)
        : await removeMemberAction(workspaceId, member.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setRoster({
        ok: true,
        members: role
          ? roster.members.map((row) => (row.id === member.id ? { ...row, role } : row))
          : roster.members.filter((row) => row.id !== member.id),
      });
      toast.success(role ? "Access updated." : "Workspace access removed.");
    } catch {
      toast.error("Could not update access. Refresh the member list and try again.");
    } finally {
      setPending(null);
      setRemoval(null);
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Workspace members">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">Workspace members</h3>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Refresh members"
          disabled={Boolean(pending) || !roster}
          onClick={() => {
            setRoster(null);
            setRefresh((current) => current + 1);
          }}
        >
          {roster ? <RefreshCwIcon /> : <Spinner />}
        </Button>
      </div>
      {roster && !roster.ok && <FieldError>{roster.error}</FieldError>}
      {roster?.ok && (
        <ul className="flex max-h-48 flex-col gap-3 overflow-y-auto">
          {roster.members.map((member) => (
            <li className="flex items-center justify-between gap-3" key={member.id}>
              <div className="min-w-0">
                <p className="truncate">{member.name}</p>
                <p className="truncate text-xs text-muted-foreground">{member.email}</p>
              </div>
              {member.role === "owner" ? (
                <Badge variant="secondary">Owner</Badge>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button size="sm" variant="outline" />}
                    disabled={Boolean(pending)}
                    aria-label={`Access for ${member.name}`}
                  >
                    {member.role === "member" ? "Editor" : "Viewer"}
                    {pending === member.id ? (
                      <Spinner data-icon="inline-end" />
                    ) : (
                      <ChevronDownIcon data-icon="inline-end" />
                    )}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuRadioGroup
                      value={member.role}
                      onValueChange={(next) => {
                        if (isInviteRole(next) && next !== member.role)
                          void changeAccess(member, next);
                      }}
                    >
                      <DropdownMenuRadioItem closeOnClick value="member">Editor</DropdownMenuRadioItem>
                      <DropdownMenuRadioItem closeOnClick value="viewer">Viewer</DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setRemoval(member)}
                      >
                        Remove access
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      )}
      <AlertDialog
        open={Boolean(removal)}
        onOpenChange={(open) => {
          if (!open && !pending) setRemoval(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove workspace access?</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {removal?.name} ({removal?.email}) will lose access to all workspace documents.
              Anyone with an active invitation can rejoin. Regenerate any links you shared with
              this person to prevent rejoining.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(pending)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={Boolean(pending)}
              onClick={() => {
                if (removal) void changeAccess(removal, null);
              }}
            >
              {pending && <Spinner data-icon="inline-start" />}
              Remove access
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
