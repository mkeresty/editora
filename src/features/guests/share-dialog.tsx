"use client";

import { useState } from "react";
import { Share2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { manageGuestsAction } from "./actions";

type Access = NonNullable<Awaited<ReturnType<typeof manageGuestsAction>>>;

export function ShareDialog({
  documentId,
  owner,
}: {
  documentId: string;
  owner: boolean;
}) {
  const [access, setAccess] = useState<Access | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh(operation: Parameters<typeof manageGuestsAction>[1]) {
    setBusy(true);
    try {
      const result = await manageGuestsAction(documentId, operation);
      if (!result) throw new Error("Denied");
      setAccess((previous) => ({
        ...result,
        invite:
          result.invite ??
          (result.grants.some(
            (grant) => grant.id === previous?.invite?.id && grant.name === null,
          )
            ? (previous?.invite ?? null)
            : null),
      }));
    } catch {
      setAccess(null);
      toast.error(
        "Could not manage guest access. Check your permissions and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copy(path: string) {
    try {
      await navigator.clipboard.writeText(window.location.origin + path);
      toast.success(
        path.startsWith("/app")
          ? "Link copied. Only workspace members can open it."
          : "One-time guest link copied.",
      );
    } catch {
      toast.error("Could not copy. Select the link and copy it manually.");
    }
  }

  const trigger = (
    <Button
      variant="outline"
      size="sm"
      data-command="share"
      aria-label="Share"
      title={owner ? "Share document" : "Copy a link for workspace members"}
      onClick={owner ? undefined : () => void copy("/app/doc/" + documentId)}
    >
      <Share2Icon data-icon="inline-start" />
      <span className="hidden @xl:inline">Share</span>
    </Button>
  );
  if (!owner) return trigger;
  const pending = access?.grants.some((grant) => grant.name === null);
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) void refresh({ kind: "list" });
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
          <DialogDescription>
            Members can use their workspace link. Guests can only read this
            document’s saved Markdown, without discussions or history.
          </DialogDescription>
        </DialogHeader>
        <Button
          variant="outline"
          onClick={() => void copy("/app/doc/" + documentId)}
        >
          Copy workspace link
        </Button>
        <section className="flex min-w-0 flex-col gap-3 border-t pt-4">
          <h3 className="font-medium">Guest access</h3>
          <p className="text-sm text-muted-foreground">
            The first person to accept the link while signed in can read until
            you revoke access. Unused links expire after 24 hours. Creating a
            new link replaces the unused one.
          </p>
          <Button
            disabled={busy}
            onClick={() => void refresh({ kind: "invite" })}
          >
            {pending ? "Replace guest link" : "Create guest link"}
          </Button>
          {access?.invite && !busy ? (
            <div className="flex gap-2">
              <Input
                aria-label="Guest link"
                readOnly
                value={window.location.origin + "/guest#" + access.invite.token}
                onFocus={(event) => event.target.select()}
              />
              <Button
                variant="outline"
                onClick={() => void copy("/guest#" + access.invite!.token)}
              >
                Copy
              </Button>
            </div>
          ) : null}
          {access?.grants.map((grant) => (
            <div
              key={grant.id}
              className="flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="truncate">
                  {grant.name ?? "Unused invitation"}
                </div>
                {grant.email ? (
                  <div className="truncate text-xs text-muted-foreground">
                    {grant.email}
                  </div>
                ) : null}
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={"Revoke " + (grant.name ?? "unused invitation")}
                onClick={() => void refresh({ kind: "remove", id: grant.id })}
              >
                Revoke
              </Button>
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void refresh({ kind: "list" })}
          >
            Refresh guest list
          </Button>
        </section>
      </DialogContent>
    </Dialog>
  );
}
