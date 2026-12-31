import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { disconnectGithub } from "@/features/github/actions";
import { GithubDirectories } from "@/features/github/directories";
import { githubInstallationUrl } from "@/features/github/installation";
import { getGithubSyncStates, syncAllowed } from "@/lib/github/sync";
import { listGithubDirectories } from "@/lib/github/directories";
import {
  githubConfig,
  githubConfigured,
  getGithubToken,
} from "@/lib/github/auth";
import { listUnlinkedNotes } from "@/lib/github/source";
import { AppShell } from "@/features/workspace/app-shell";
import {
  getWorkspaceContext,
  getWorkspaceShell,
} from "@/lib/workspaces/context";

export default async function GithubPage({
  searchParams,
}: PageProps<"/app/github">) {
  const { userId, workspaces } = await getWorkspaceContext();
  const { workspaceId, folderId, error } = await searchParams;
  if (
    !githubConfigured(typeof workspaceId === "string" ? workspaceId : undefined)
  )
    notFound();
  const workspace = workspaces.find(
    (item) => item.id === workspaceId && item.role === "owner",
  );
  if (!workspace && (workspaceId || error !== "authorization")) notFound();
  const connected =
    workspace && Boolean(await getGithubToken(userId, workspace.id));
  const publishEnabled = Boolean(githubConfig(true));
  const readerUrl = githubInstallationUrl(process.env.GITHUB_APP_SLUG);
  const publisherUrl = publishEnabled
    ? githubInstallationUrl(process.env.GITHUB_PUBLISH_SLUG)
    : null;
  const canPublish =
    workspace &&
    connected &&
    publishEnabled &&
    Boolean(await getGithubToken(userId, workspace.id, true));
  const syncStates = workspace
    ? await getGithubSyncStates(userId, workspace.id)
    : [];
  const connections =
    workspace && (connected || syncStates.length)
      ? await listGithubDirectories(userId, workspace.id)
      : [];
  const setup = workspace && readerUrl && (
    <section
      aria-label="GitHub App setup"
      className="flex flex-col gap-3 text-sm"
    >
      <h2 className="text-base font-medium">Set up repository access</h2>
      <p className="leading-relaxed text-muted-foreground">
        Install the reader to import Markdown.{" "}
        {publisherUrl && (
          <>
            For two-way sync or publishing, install the publisher on the same
            repository to allow writes.{" "}
          </>
        )}
        Choose <strong>Only select repositories</strong> on GitHub to limit
        access to the repositories you want to use.
      </p>
      <div className="flex flex-wrap gap-2">
        <InstallationLink href={readerUrl} app="reader" />
        {publisherUrl && (
          <InstallationLink href={publisherUrl} app="publisher" />
        )}
      </div>
      <p className="leading-relaxed text-muted-foreground">
        After installation or organization approval, return here and choose{" "}
        <strong>{connected ? "Connect folder" : "Connect GitHub"}</strong>.
      </p>
    </section>
  );
  return (
    <AppShell {...await getWorkspaceShell(undefined, workspace?.id)}>
      <div className="@container flex h-svh w-full min-w-0 flex-1 flex-col bg-workspace">
        <nav className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 pr-5 pl-16 text-sm text-muted-foreground sm:pr-7 sm:pl-20">
          <Link
            href="/app"
            className="inline-flex items-center gap-2 hover:text-foreground"
          >
            <ArrowLeftIcon className="size-4" /> Back to workspace
          </Link>
          <a
            href="https://github.com/settings/installations"
            data-command="githubInstallations"
            className="inline-flex items-center gap-1.5 hover:text-foreground"
            target="_blank"
            rel="noopener noreferrer"
          >
            Manage GitHub Apps <ExternalLinkIcon className="size-3.5" />
          </a>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-7 px-5 py-7 sm:px-10 sm:py-10">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-5">
              <h1 className="font-heading text-4xl font-medium tracking-tight">
                GitHub files
              </h1>
              {workspace && (
                <span className="text-sm wrap-anywhere text-muted-foreground">
                  {workspace.name}
                </span>
              )}
            </header>
            {error === "authorization" && (
              <FieldError>
                GitHub authorization failed or expired. Start again from your
                workspace.
              </FieldError>
            )}
            {workspace && (
              <div className="grid gap-7 @3xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] @3xl:gap-10">
                <div className="flex min-w-0 flex-col gap-6">
                  {!connected && setup}
                  {!connected && (
                    <form
                      action="/api/github/connect"
                      method="post"
                      className="flex flex-col items-start gap-4"
                    >
                      <p className="text-sm">
                        {!readerUrl &&
                          "Install the GitHub App on the repository first. "}
                        Authorize read access for this browser session for up to
                        30 minutes.
                      </p>
                      <input
                        type="hidden"
                        name="workspaceId"
                        value={workspace.id}
                      />
                      <Button data-command="githubConnect" type="submit">
                        Connect GitHub
                      </Button>
                    </form>
                  )}
                  {(connected || syncStates.length > 0) && (
                    <GithubDirectories
                      key={workspace.id}
                      workspaceId={workspace.id}
                      connections={
                        connected
                          ? connections
                          : connections.filter((c) =>
                              syncStates.some((s) => s.folderId === c.id),
                            )
                      }
                      preferredFolderId={
                        typeof folderId === "string" ? folderId : undefined
                      }
                      syncStates={syncStates}
                      syncFolderIds={
                        publishEnabled
                          ? connections
                              .filter((c) => syncAllowed(c.repository))
                              .map((c) => c.id)
                          : []
                      }
                      connected={Boolean(connected)}
                      notes={
                        canPublish
                          ? await listUnlinkedNotes(userId, workspace.id)
                          : undefined
                      }
                    />
                  )}
                </div>
                <aside className="flex min-w-0 flex-col gap-6 border-t pt-6 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-8">
                  <section className="flex flex-col gap-2 wrap-anywhere">
                    <h2 className="text-sm font-medium">Workspace access</h2>

                    <p className="text-sm leading-relaxed text-muted-foreground">
                      When you import a file, everyone in{" "}
                      <strong>{workspace.name}</strong> will be able to read the
                      imported copy, including people without repository access.
                    </p>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      By default, Editora autosaves only to this workspace.{" "}
                      {publishEnabled
                        ? "Connect a folder to enable automatic two-way sync, or connect the manual publisher to review changes and approve a commit to the selected branch."
                        : "This connection can only read files from GitHub."}
                    </p>
                  </section>
                  <section
                    aria-label="Personal editing"
                    className="flex flex-col items-start gap-2 border-t pt-5 text-sm"
                  >
                    <h2 className="font-medium">Edit without importing</h2>
                    <p className="leading-relaxed text-muted-foreground">
                      Keep Markdown in GitHub and drafts in this browser tab.
                      Editora handles requests without saving a workspace copy.
                      Existing syncs continue separately.
                    </p>
                    <Link
                      data-command="githubDirect"
                      className={buttonVariants({ variant: "outline" })}
                      href={`/app/github/direct?workspaceId=${workspace.id}`}
                    >
                      GitHub only
                    </Link>
                  </section>
                  {connected && setup && (
                    <div className="border-t pt-5">{setup}</div>
                  )}
                  {connected && (
                    <div className="flex flex-col gap-4 border-t pt-5">
                      {publishEnabled &&
                        (canPublish ? (
                          <p className="text-sm">
                            Publisher connected. Each note links to one branch
                            and file. You can use different repositories in this
                            workspace.
                          </p>
                        ) : (
                          <form
                            method="post"
                            action="/api/github/connect"
                            className="flex flex-col items-start gap-3"
                          >
                            <p className="text-sm">
                              Manual publishing uses a separate GitHub App with
                              write access for up to ten minutes. You will
                              review the changes before committing.
                            </p>
                            <input
                              type="hidden"
                              name="workspaceId"
                              value={workspace.id}
                            />
                            <input
                              type="hidden"
                              name="purpose"
                              value="publish"
                            />
                            <Button
                              data-command="githubConnectPublisher"
                              variant="outline"
                              type="submit"
                            >
                              Connect publisher
                            </Button>
                          </form>
                        ))}
                      <form action={disconnectGithub}>
                        <Button data-command="githubEnd" variant="outline" type="submit">
                          End GitHub session
                        </Button>
                      </form>
                    </div>
                  )}
                </aside>
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function InstallationLink({
  href,
  app,
}: {
  href: string;
  app: "reader" | "publisher";
}) {
  return (
    <a
      className={buttonVariants({ variant: "outline" })}
      data-command={app === "reader" ? "githubReader" : "githubPublisher"}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      Install {app}
      <ExternalLinkIcon data-icon="inline-end" />
    </a>
  );
}
