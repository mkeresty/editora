import { UsersIcon, XCircleIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { joinWorkspaceAction } from "@/features/workspace/selection-actions";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { getInvitePreview } from "@/lib/workspaces/server";

export default async function JoinWorkspacePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { workspaces } = await getWorkspaceContext();
  const invite = await getInvitePreview(token);
  const membership = workspaces.find((item) => item.id === invite?.workspaceId);

  // Only the form POST can accept an invite. Opening or prefetching a link
  // never joins a workspace or changes the user's selection.
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      {invite ? (
        <>
          <UsersIcon className="size-8 text-muted-foreground" aria-hidden />
          <div>
            <h1 className="font-heading text-lg font-semibold">
              {membership ? "Open" : "Join"} {invite.workspaceName}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {membership
                ? "You already belong to this workspace. Your access will stay the same."
                : invite.role === "viewer"
                  ? "You’ll be able to view every document in this workspace."
                  : "You’ll be able to view and edit every document in this workspace."}
            </p>
          </div>
          <form
            action={joinWorkspaceAction.bind(null, token)}
            className="flex gap-2"
          >
            <Button variant="outline" nativeButton={false} render={<Link href="/app" />}>
              Cancel
            </Button>
            <Button type="submit">
              {membership ? "Open workspace" : "Join workspace"}
            </Button>
          </form>
        </>
      ) : (
        <>
          <XCircleIcon className="size-8 text-muted-foreground" aria-hidden />
          <div>
            <h1 className="font-heading text-lg font-semibold">
              This invite link is not valid
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Ask the workspace owner for a fresh link and try again.
            </p>
          </div>
          <Button nativeButton={false} render={<Link href="/app" />}>Go to your workspace</Button>
        </>
      )}
    </main>
  );
}
