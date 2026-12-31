import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { GithubDirectEditor } from "@/features/github/direct-editor";
import {
  githubConfig,
  githubConfigured,
  getGithubToken,
} from "@/lib/github/auth";
import { AppShell } from "@/features/workspace/app-shell";
import {
  getWorkspaceContext,
  getWorkspaceShell,
} from "@/lib/workspaces/context";

export default async function DirectPage({
  searchParams,
}: PageProps<"/app/github/direct">) {
  const { workspaceId, error } = await searchParams;
  const { userId, workspaces } = await getWorkspaceContext();
  if (
    typeof workspaceId !== "string" ||
    !githubConfigured(workspaceId) ||
    !workspaces.some((item) => item.id === workspaceId && item.role === "owner")
  )
    notFound();

  const connected = Boolean(await getGithubToken(userId, workspaceId));
  const canPublish =
    connected && Boolean(await getGithubToken(userId, workspaceId, true));
  return (
    <AppShell {...await getWorkspaceShell(undefined, workspaceId)}>
      <div className="@container flex h-svh w-full min-w-0 flex-1 flex-col bg-workspace">
        <nav className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 pr-5 pl-16 text-sm text-muted-foreground sm:pr-7 sm:pl-20">
          <Link
            data-command="githubSetup"
            className="inline-flex items-center gap-2 hover:text-foreground"
            href={`/app/github?workspaceId=${workspaceId}`}
          >
            <ArrowLeftIcon className="size-4" /> Back to GitHub files
          </Link>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-7 sm:px-10 sm:py-10">
            <header className="flex flex-col gap-3">
              <h1 className="font-heading text-4xl font-medium tracking-tight">
                GitHub only
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Edit Markdown privately in this browser. Editora processes file
                contents in transit without saving a workspace copy. GitHub
                keeps commits and history. Anyone with repository access can see
                committed changes.
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Existing syncs can still copy commits into a workspace. Use a
                separate folder or stop syncing that folder first.
              </p>
              <details className="text-sm leading-relaxed text-muted-foreground">
                <summary className="cursor-pointer text-foreground">
                  What stays on Editora?
                </summary>
                <p className="mt-2">
                  Your account and workspace remain on Editora. This editor uses
                  temporary access cookies and keeps unsaved drafts in this tab.
                  Workspace search, comments, live collaboration and background
                  sync are unavailable here.
                </p>
              </details>
            </header>
            {error === "authorization" && (
              <FieldError>
                GitHub authorization failed or expired. Please reconnect.
              </FieldError>
            )}
            {!canPublish && (!connected || githubConfig(true)) && (
              <form
                method="post"
                action="/api/github/connect"
                className="flex flex-wrap items-center gap-3"
              >
                <input type="hidden" name="workspaceId" value={workspaceId} />
                <input type="hidden" name="direct" value="yes" />
                {connected && (
                  <input type="hidden" name="purpose" value="publish" />
                )}
                <Button
                  data-command={
                    connected ? "githubConnectPublisher" : "githubConnect"
                  }
                  type="submit"
                >
                  {connected ? "Connect publisher" : "Connect GitHub"}
                </Button>
                <p className="text-sm text-muted-foreground">
                  {connected
                    ? "Allow commits for up to 10 minutes."
                    : "Allow reading for up to 30 minutes."}
                </p>
              </form>
            )}
            {connected && (
              <GithubDirectEditor
                key={userId + workspaceId}
                userId={userId}
                workspaceId={workspaceId}
                canPublish={canPublish}
              />
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
