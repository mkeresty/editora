"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { GithubLink } from "./github-link";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { GithubDirectory } from "@/lib/github/directories";
import { stopGithubSyncAction } from "./sync-actions";

export type SyncState = {
  folderId: string;
  status: string;
  lastRun: string | null;
  conflicts: string[];
  linked?: { path: string; documentId: string }[];
};

export function SyncConsent({
  workspaceId,
  connection,
}: {
  workspaceId: string;
  connection: GithubDirectory;
}) {
  return (
    <form
      method="post"
      action="/api/github/connect"
      className="flex flex-col items-start gap-3 rounded-lg border p-4"
    >
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="folderId" value={connection.id} />
      <input type="hidden" name="purpose" value="sync" />
      <Field>
        <FieldLabel>
          <input
            type="checkbox"
            className="size-4"
            data-command="githubSync"
            name="approveSync"
            value="yes"
            required
            aria-describedby="sync-disclosure"
          />
          Allow automatic two-way sync
        </FieldLabel>
        <FieldDescription id="sync-disclosure" className="wrap-anywhere">
          All supported Markdown in this GitHub folder, including subfolders,
          will be shared with everyone in the workspace. Existing notes, new
          notes and everyone’s edits in <strong>{connection.name}</strong> will
          be committed to{" "}
          <strong>
            {connection.repository} · {connection.branch} · /
            {connection.directory}
          </strong>{" "}
          without review. Editora stores encrypted GitHub access and keeps
          syncing after you close the browser or end the session, until you stop
          sync or revoke access.
        </FieldDescription>
      </Field>
      <Button type="submit">Authorize automatic sync</Button>
    </form>
  );
}

export function SyncStatus({
  connection,
  workspaceId,
  state,
}: {
  workspaceId: string;
  connection: GithubDirectory;
  state: SyncState;
}) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) router.refresh();
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return (
    <section
      aria-label="Automatic sync"
      className="flex flex-col gap-3 rounded-lg border p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium" role="status">
          Automatic sync · {state.status}
        </h3>
        <form
          action={stopGithubSyncAction.bind(null, workspaceId, state.folderId)}
        >
          <Button data-command="githubStop" variant="outline" type="submit" size="sm">
            Stop sync
          </Button>
        </form>
      </div>
      <p className="text-muted-foreground">
        {state.lastRun ? (
          <>
            Last checked{" "}
            <time dateTime={state.lastRun}>
              {new Date(state.lastRun).toUTCString()}
            </time>
            .
          </>
        ) : (
          "Waiting for the first sync."
        )}{" "}
        {state.status === "error"
          ? "Check GitHub access. To reauthorize, stop sync and connect again."
          : state.status === "conflict"
            ? "Check the paths below. Missing files are preserved on the other side. For conflicting edits, make both copies identical to resume syncing that file."
            : "Sync continues after you end this browser session."}
      </p>
      {state.conflicts.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className="font-medium">Needs review</h4>
          <ul className="max-h-48 overflow-auto text-muted-foreground">
            {state.conflicts.map((path) => (
              <li key={path} className="wrap-anywhere">
                {path}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!state.linked?.length && (
        <div className="flex max-h-64 flex-col gap-1 overflow-auto">
          <h4 className="font-medium">Linked notes</h4>
          {state.linked.map(({ path, documentId }) => (
            <div key={documentId} className="flex items-center gap-2">
              <Link
                className="wrap-anywhere underline"
                href={"/app/doc/" + documentId}
              >
                {path}
              </Link>{" "}
              <GithubLink source={connection} path={path} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
