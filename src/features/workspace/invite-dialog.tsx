"use client";

import { CopyIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  getInviteTokenAction,
  regenerateInviteTokenAction,
  type InviteResult,
} from "@/features/workspace/invite-actions";
import { isInviteRole, type InviteRole } from "@/lib/workspaces/access";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { MemberList } from "./member-list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function InviteDialog({
  workspaceId,
  workspaceName,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  workspaceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite to {workspaceName}</DialogTitle>
          <DialogDescription>
            Anyone who signs in with this link can join the workspace and access all its
            documents. Existing members keep their current permissions.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <>
            <InviteOptions key={workspaceId} workspaceId={workspaceId} />
            <Separator />
            <MemberList key={`roster-${workspaceId}`} workspaceId={workspaceId} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function InviteOptions({ workspaceId }: { workspaceId: string }) {
  const [role, setRole] = useState<InviteRole>("member");
  return (
    <FieldGroup>
      <Field>
        <ToggleGroup
          variant="outline"
          spacing={0}
          aria-label="Invite permissions"
          value={[role]}
          onValueChange={([next]) => {
            if (isInviteRole(next)) setRole(next);
          }}
        >
          <ToggleGroupItem className="flex-1" value="member">
            Can edit
          </ToggleGroupItem>
          <ToggleGroupItem className="flex-1" value="viewer">
            Can view
          </ToggleGroupItem>
        </ToggleGroup>
        <FieldDescription>
          {role === "member"
            ? "Editors can create, change and delete documents and folders."
            : "Viewers can read and download documents."}
        </FieldDescription>
      </Field>
      {/* Never show a previous role's token, even briefly while loading. */}
      <InviteLink key={role} workspaceId={workspaceId} role={role} />
    </FieldGroup>
  );
}

function InviteLink({ workspaceId, role }: { workspaceId: string; role: InviteRole }) {
  const [result, setResult] = useState<InviteResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getInviteTokenAction(workspaceId, role)
      .then((next) => {
        if (!cancelled) setResult(next);
      })
      .catch(() => {
        if (!cancelled) setResult({ ok: false, error: "Could not load the invite link." });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, role]);

  const link = result?.ok ? `${window.location.origin}/app/join/${result.token}` : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Invite link copied.");
    } catch {
      toast.error("Could not copy the link. Select it and copy manually.");
    }
  }

  async function refresh() {
    const rotate = result?.ok;
    setResult(null);
    try {
      const next = rotate
        ? await regenerateInviteTokenAction(workspaceId, role)
        : await getInviteTokenAction(workspaceId, role);
      setResult(next);
      if (rotate && next.ok) toast.success("Previous invite link revoked.");
    } catch {
      setResult({ ok: false, error: "Could not load the invite link." });
    }
  }

  return (
    <Field data-invalid={result?.ok === false}>
      <InputGroup>
        <InputGroupInput
          readOnly
          value={link}
          placeholder={result ? "Link unavailable" : "Loading…"}
          aria-label="Invite link"
          aria-invalid={result?.ok === false}
          onFocus={(event) => event.currentTarget.select()}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            onClick={() => void copy()}
            disabled={!link}
            aria-label="Copy invitation URL"
          >
            <CopyIcon />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {result && !result.ok ? (
        <FieldError>{result.error}</FieldError>
      ) : (
        <FieldDescription>
          Regenerating revokes only the previous {role === "member" ? "edit" : "view"} link.
        </FieldDescription>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={!result}>
          <RefreshCwIcon data-icon="inline-start" />
          {result?.ok === false ? "Try again" : "Regenerate link"}
        </Button>
      </div>
    </Field>
  );
}
