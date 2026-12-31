import { ExternalLinkIcon, GitBranchIcon } from "lucide-react";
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
import { getWorkspaceContext } from "@/lib/workspaces/context";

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
  return (
    <main className="h-svh overflow-y-auto bg-workspace">
      <div className="mx-auto flex max-w-lg flex-col gap-6 px-6 py-12">
        <Link
          href="/app"
          className="text-sm text-muted-foreground hover:underline"
        >
          Back to workspace
        </Link>
        <div className="flex flex-col gap-3">
          <GitBranchIcon className="size-6" />
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            GitHub files
          </h1>
          {workspace && (
            <>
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
            </>
          )}
        </div>
        {error === "authorization" && (
          <FieldError>
            GitHub authorization failed or expired. Start again from your
            workspace.
          </FieldError>
        )}
        {workspace && readerUrl && (
          <section
            aria-label="GitHub App setup"
            className="flex flex-col gap-3 text-sm"
          >
            <h2 className="font-medium">Set up repository access</h2>
            <p className="leading-relaxed text-muted-foreground">
              Install the reader to import Markdown.{" "}
              {publisherUrl && (
                <>
                  For two-way sync or publishing, install the publisher on the
                  same repository to allow writes.{" "}
                </>
              )}
              Choose <strong>Only select repositories</strong> on GitHub to
              limit access to the repositories you want to use.
            </p>
            <div className="flex flex-wrap gap-2">
              <InstallationLink href={readerUrl} label="Install reader" />
              {publisherUrl && (
                <InstallationLink
                  href={publisherUrl}
                  label="Install publisher"
                />
              )}
            </div>
            <p className="leading-relaxed text-muted-foreground">
              Each link opens a new tab. Return here after installation or
              organization approval and choose{" "}
              <strong>{connected ? "Connect folder" : "Connect GitHub"}</strong>
              .
            </p>
          </section>
        )}
        {workspace && (
          <section
            aria-label="Personal editing"
            className="flex flex-col items-start gap-2 border-y py-5 text-sm"
          >
            <h2 className="font-medium">Edit without importing</h2>
            <p className="leading-relaxed text-muted-foreground">
              Keep Markdown in GitHub and drafts in this browser tab. Editora
              handles requests without saving a workspace copy. Existing syncs
              continue separately.
            </p>
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={`/app/github/direct?workspaceId=${workspace.id}`}
            >
              GitHub only
            </Link>
          </section>
        )}
        {workspace && (connected || syncStates.length > 0) && (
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
        {workspace &&
          (connected ? (
            <>
              {publishEnabled &&
                (canPublish ? (
                  <p className="text-sm">
                    Publisher connected. Each note links to one branch and file.
                    You can use different repositories in this workspace.
                  </p>
                ) : (
                  <form
                    method="post"
                    action="/api/github/connect"
                    className="flex flex-col items-start gap-3"
                  >
                    <p className="text-sm">
                      Manual publishing uses a separate GitHub App with write
                      access for up to ten minutes. You will review the changes
                      before committing.
                    </p>
                    <input
                      type="hidden"
                      name="workspaceId"
                      value={workspace.id}
                    />
                    <input type="hidden" name="purpose" value="publish" />
                    <Button variant="outline" type="submit">
                      Connect publisher
                    </Button>
                  </form>
                ))}
              <form action={disconnectGithub}>
                <Button variant="outline" type="submit">
                  End GitHub session
                </Button>
              </form>
            </>
          ) : (
            <form
              action="/api/github/connect"
              method="post"
              className="flex flex-col items-start gap-4"
            >
              <p className="text-sm">
                {!readerUrl &&
                  "Install the GitHub App on the repository first. "}
                Authorize read access for this browser session for up to 30
                minutes.
              </p>
              <input type="hidden" name="workspaceId" value={workspace.id} />
              <Button type="submit">Connect GitHub</Button>
            </form>
          ))}
      </div>
    </main>
  );
}

function InstallationLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      className={buttonVariants({ variant: "outline" })}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label}
      <ExternalLinkIcon data-icon="inline-end" />
    </a>
  );
}
