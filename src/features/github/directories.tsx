"use client";

import { FolderGit2Icon } from "lucide-react";
import Link from "next/link";
import {
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";

import { GithubLink } from "./github-link";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import type { GithubDirectory } from "@/lib/github/directories";
import {
  githubDirectoryAction,
  type DirectoryState,
} from "./directory-actions";
import { SyncConsent, SyncStatus, type SyncState } from "./folder-sync";
import { GithubImportForm } from "./import-form";

type Destination = { repository: string; branch: string; path: string };

const subscribeToHydration = () => () => {};

export function GithubDirectories({
  workspaceId,
  connections,
  connected,
  syncStates,
  syncFolderIds,
  preferredFolderId,
  notes,
}: {
  workspaceId: string;
  connections: GithubDirectory[];
  connected: boolean;
  syncStates: SyncState[];
  syncFolderIds: string[];
  preferredFolderId?: string;
  notes?: { id: string; title: string }[];
}) {
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const [folderId, setFolderId] = useState(preferredFolderId);
  const [connecting, setConnecting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<DirectoryState>(null);
  const [pending, start] = useTransition();
  const [newFile, setNewFile] = useState(false);
  const [initial, setInitial] = useState<Destination>();
  const [comparison, setComparison] = useState(0);
  const singleFile = useRef<HTMLElement>(null);
  const current = connections.find((c) => c.id === folderId) ?? connections[0];
  const sync = syncStates.find((s) => s.folderId === current?.id);
  const listing =
    result && "connection" in result && result.connection.id === current?.id
      ? result
      : null;

  function chooseFile(connection: GithubDirectory, path?: string) {
    setComparison((n) => n + 1);
    setNewFile(path === undefined);
    setInitial({
      repository: connection.repository,
      branch: connection.branch,
      path: path ?? (connection.directory ? connection.directory + "/" : ""),
    });
    singleFile.current?.focus();
    singleFile.current?.scrollIntoView({ block: "start" });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    start(async () => {
      try {
        // Submit only the selected paths, never the full previous tree.
        const next = await githubDirectoryAction(workspaceId, null, data);
        setResult(next);
        if (next && "connection" in next) {
          if (current?.id !== next.connection.id) setInitial(undefined);
          setFolderId(next.connection.id);
          setConnecting(false);
        }
        if (next && "disconnected" in next) {
          setFolderId(undefined);
          setInitial(undefined);
        }
      } catch {
        setResult({
          error:
            "Could not confirm the change. Check your workspace and try again.",
        });
      } finally {
        setConfirm(false);
      }
    });
  }

  return (
    <>
      <section
        aria-label="GitHub folders"
        className="flex min-w-0 flex-col gap-4"
        aria-busy={pending}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">GitHub folders</h2>
          {connected && (
            <Button
              type="button"
              variant="outline"
              disabled={!hydrated || pending}
              data-command={connecting ? undefined : "githubFolder"}
              aria-expanded={connecting}
              onClick={() => {
                setConnecting(!connecting);
                setConfirm(false);
                setResult(null);
              }}
            >
              <FolderGit2Icon data-icon="inline-start" />
              {connecting ? "Cancel" : "Connect folder"}
            </Button>
          )}
        </div>
        {connecting ? (
          <form method="post" onSubmit={submit}>
            <input type="hidden" name="intent" value="connect" />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="collection-name">
                  Collection name
                </FieldLabel>
                <Input
                  id="collection-name"
                  name="name"
                  placeholder="Team handbook"
                  required
                  disabled={pending}
                  maxLength={120}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="folder-repo">GitHub repository</FieldLabel>
                <Input
                  id="folder-repo"
                  name="repository"
                  placeholder="owner/repository"
                  required
                  maxLength={140}
                  disabled={pending}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="folder-branch">GitHub branch</FieldLabel>
                <Input
                  id="folder-branch"
                  name="branch"
                  placeholder="Default branch"
                  maxLength={255}
                  disabled={pending}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="folder-path">Directory path</FieldLabel>
                <Input
                  id="folder-path"
                  name="directory"
                  placeholder="docs/handbook"
                  maxLength={1024}
                  disabled={pending}
                />
                <FieldDescription>
                  Leave blank for the repository root. After connecting, choose
                  automatic sync or select individual files.
                </FieldDescription>
              </Field>
              <Button data-command="githubConnectFolder" type="submit" disabled={pending}>
                Connect and browse
              </Button>
            </FieldGroup>
          </form>
        ) : current ? (
          <>
            <Field>
              <FieldLabel htmlFor="connected-folder">
                Connected folder
              </FieldLabel>
              <select
                data-command="githubSelectFolder"
                id="connected-folder"
                className="h-9 min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
                value={current.id}
                disabled={pending}
                onChange={(e) => {
                  setFolderId(e.target.value);
                  setConfirm(false);
                  setResult(null);
                  setInitial(undefined);
                }}
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.repository} / {c.directory || "root"} (
                    {c.branch})
                  </option>
                ))}
              </select>
              <FieldDescription className="wrap-anywhere">
                <GithubLink source={current}>{current.repository}</GithubLink> ·{" "}
                {current.branch} ·{" "}
                <GithubLink
                  source={current}
                  path={current.directory}
                  folder
                  current
                >
                  /{current.directory || "root"}
                </GithubLink>
              </FieldDescription>
            </Field>
            {sync ? (
              <SyncStatus
                connection={current}
                workspaceId={workspaceId}
                state={sync}
              />
            ) : connected && syncFolderIds.includes(current.id) && !confirm ? (
              <SyncConsent
                key={current.id}
                workspaceId={workspaceId}
                connection={current}
              />
            ) : null}
            {!sync && connected && (
              <div className="flex flex-wrap items-center gap-2">
                <form method="post" onSubmit={submit}>
                  <input type="hidden" name="intent" value="browse" />
                  <input type="hidden" name="folderId" value={current.id} />
                  <Button
                    data-command={listing ? "githubRefresh" : "githubBrowse"}
                    type="submit"
                    variant="outline"
                    disabled={pending}
                  >
                    {listing ? "Refresh files" : "Browse files"}
                  </Button>
                </form>
                {!!notes?.length && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    data-command="githubPublishFolder"
                    onClick={() => chooseFile(current)}
                  >
                    Publish to folder
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  data-command={confirm ? undefined : "githubDisconnect"}
                  onClick={() => setConfirm(!confirm)}
                >
                  {confirm ? "Cancel" : "Disconnect folder"}
                </Button>
              </div>
            )}
            {!sync &&
              connected &&
              (confirm ? (
                <form
                  method="post"
                  onSubmit={submit}
                  className="flex flex-col items-start gap-2"
                >
                  <input type="hidden" name="intent" value="disconnect" />
                  <input type="hidden" name="folderId" value={current.id} />
                  <p className="text-sm">
                    Disconnect {current.name}? Your collection, notes and
                    individual file links will stay in Editora. GitHub files
                    stay unchanged.
                  </p>
                  <Button
                    variant="destructive"
                    type="submit"
                    disabled={pending}
                  >
                    Confirm disconnect
                  </Button>
                </form>
              ) : (
                listing && (
                  <DirectoryFiles
                    key={JSON.stringify([
                      listing.connection.id,
                      listing.commitSha,
                      listing.imported,
                    ])}
                    listing={listing}
                    pending={pending}
                    submit={submit}
                    compare={(path) => chooseFile(current, path)}
                  />
                )
              ))}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Connect a repository folder to a collection and choose several notes
            at once. You can connect more than one repository.
          </p>
        )}
        {pending ? (
          <Spinner role="status" aria-label="Loading folder" />
        ) : result && "error" in result ? (
          <FieldError>{result.error}</FieldError>
        ) : result && "disconnected" in result ? (
          <p role="status" className="text-sm">
            Folder disconnected. Your notes are still available.
          </p>
        ) : null}
      </section>
      {connected && (
        <>
          <Separator />
          <section
            ref={singleFile}
            tabIndex={-1}
            className="flex min-w-0 flex-col gap-4"
            aria-label="Single Markdown file"
          >
            <h2 className="font-medium">Single Markdown file</h2>
            <GithubImportForm
              key={initial ? comparison : "default"}
              workspaceId={workspaceId}
              notes={notes}
              initial={initial}
              newFile={Boolean(initial) && newFile}
            />
          </section>
        </>
      )}
    </>
  );
}

function DirectoryFiles({
  listing,
  pending,
  submit,
  compare,
}: {
  listing: Extract<DirectoryState, { files: string[] }>;
  pending: boolean;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  compare: (path: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const { connection, files, commitSha, imported = [], linked = [] } = listing;
  const added = new Set(imported.map((note) => note.path));
  const existing = linked.filter((note) => !added.has(note.path));
  const inWorkspace = new Set([...added, ...existing.map((note) => note.path)]);
  const available = files.filter((path) => !inWorkspace.has(path));
  if (!files.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No Markdown files</EmptyTitle>
          <EmptyDescription>
            Check the folder and branch, or add a Markdown file on GitHub and
            refresh.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <>
      {[
        { title: "Added to workspace", items: imported },
        { title: "Linked notes", items: existing },
      ].map(({ title, items }) =>
        items.length ? (
          <section
            key={title}
            aria-label={title}
            className="flex flex-col gap-2 text-sm"
          >
            <h3 className="font-medium" role="status">
              {title}
            </h3>
            <div className="flex max-h-64 flex-col gap-1 overflow-auto">
              {items.map(({ path, documentId }) => (
                <div
                  key={path}
                  className="flex items-center justify-between gap-2"
                >
                  <Link
                    className="wrap-anywhere underline"
                    href={"/app/doc/" + documentId}
                  >
                    {path}
                  </Link>
                  <GithubLink source={connection} path={path} />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={"Compare " + path}
                    disabled={pending}
                    onClick={() => compare(path)}
                  >
                    Compare
                  </Button>
                </div>
              ))}
            </div>
          </section>
        ) : null,
      )}
      {available.length > 0 && (
        <form method="post" onSubmit={submit}>
          <input type="hidden" name="intent" value="import" />
          <input type="hidden" name="folderId" value={connection.id} />
          <input type="hidden" name="commitSha" value={commitSha} />
          <FieldSet>
            <FieldLegend>Choose up to 10 files</FieldLegend>
            <FieldGroup
              className="max-h-64 overflow-y-auto rounded-lg border p-3"
              data-slot="checkbox-group"
            >
              {available.map((path, i) => {
                const checked = selected.includes(path);
                const disabled = pending || (!checked && selected.length >= 10);
                return (
                  <Field
                    key={path}
                    orientation="horizontal"
                    data-disabled={disabled}
                  >
                    <input
                      type="checkbox"
                      id={"folder-file-" + i}
                      name="path"
                      value={path}
                      checked={checked}
                      disabled={disabled}
                      onChange={() =>
                        setSelected(
                          checked
                            ? selected.filter((p) => p !== path)
                            : [...selected, path],
                        )
                      }
                    />
                    <FieldLabel
                      className="wrap-anywhere"
                      htmlFor={"folder-file-" + i}
                    >
                      {path}
                    </FieldLabel>
                    <GithubLink source={connection} path={path} />
                  </Field>
                );
              })}
            </FieldGroup>
            <FieldDescription>
              Everyone in the workspace can read imported notes. Changes don’t
              sync automatically.
            </FieldDescription>
            <Button data-command="githubAdd" type="submit" disabled={pending || !selected.length}>
              Add selected notes
            </Button>
          </FieldSet>
        </form>
      )}
    </>
  );
}
