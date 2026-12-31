"use client";

import {
  ArrowLeftIcon,
  DownloadIcon,
  FileTextIcon,
  GitCommitHorizontalIcon,
  RefreshCwIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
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
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";

type Location = {
  workspaceId: string;
  repository: string;
  branch: string;
  path: string;
};
type Revision = { sha: string; markdown: string };
type FileState = {
  source: Location;
  remote: Revision;
  key: string;
  draft?: Revision;
};
class Conflict extends Error {}
class DirectError extends Error {}

async function request<T>(
  source: Location,
  action: "read" | "list" | "save",
  data?: Revision,
): Promise<T> {
  const response = await fetch("/app/github/direct/file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    redirect: "error",
    body: JSON.stringify({ ...source, action, ...data }),
  });
  if (response.status === 409 && action === "save") throw new Conflict();
  if (!response.ok) {
    if (response.status === 401) {
      throw new DirectError(
        action === "save"
          ? "Publisher access expired. Download your draft, reload this page and reconnect the publisher. Reopen the same file in this tab to recover your edits."
          : "Reader access expired. Reload this page and reconnect GitHub.",
      );
    }
    // Only the direct route's sanitized validation messages are user-facing.
    if (response.status === 400 || response.status === 422) {
      const body = await response.json();
      if (typeof body.error === "string") throw new DirectError(body.error);
    }
    throw new Error();
  }
  return response.json();
}

function loadDraft(key: string): Revision | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof draft?.sha === "string" && typeof draft.markdown === "string")
      return draft;
  } catch {
    /* Storage may be blocked. Editing still works in memory. */
  }
}

function saveDraft(key: string, draft?: Revision) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function GithubDirectEditor({
  workspaceId,
  userId,
  canPublish,
}: {
  workspaceId: string;
  userId: string;
  canPublish: boolean;
}) {
  const [listing, setListing] = useState<{
    source: Location;
    files: string[];
  }>();
  const [file, setFile] = useState<FileState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function browse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const source = {
      workspaceId,
      repository: String(form.get("repository")).trim(),
      branch: String(form.get("branch")).trim(),
      path: String(form.get("folder")).trim(),
    };
    setBusy(true);
    setError("");
    setListing(undefined);
    try {
      const { files } = await request<{ files: string[] }>(source, "list");
      setListing({ source, files });
    } catch (e) {
      setError(
        e instanceof DirectError
          ? e.message
          : "Could not list files. Check the repository, branch, folder and reader access.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function open(source: Location) {
    setBusy(true);
    setError("");
    try {
      const remote = await request<Revision>(source, "read");
      const key =
        "editora:direct:" +
        JSON.stringify([
          userId,
          workspaceId,
          source.repository.toLowerCase(),
          source.branch,
          source.path,
        ]);
      const draft = loadDraft(key);
      if (draft?.markdown === remote.markdown) saveDraft(key);
      setFile({
        source,
        key,
        remote,
        draft: draft?.markdown === remote.markdown ? undefined : draft,
      });
    } catch (e) {
      setError(
        e instanceof DirectError
          ? e.message
          : "Could not open the file. Check reader access and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (file)
    return (
      <MarkdownEditor
        file={file}
        canPublish={canPublish}
        close={() => setFile(undefined)}
      />
    );
  return (
    <section aria-label="Browse GitHub" className="flex min-w-0 flex-col gap-5">
      <form onSubmit={browse} method="post">
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
            <Field>
              <FieldLabel htmlFor="direct-repository">Repository</FieldLabel>
              <Input
                id="direct-repository"
                name="repository"
                placeholder="owner/name"
                autoComplete="off"
                defaultValue={listing?.source.repository}
                disabled={busy}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="direct-branch">Branch</FieldLabel>
              <Input
                id="direct-branch"
                name="branch"
                defaultValue={listing?.source.branch ?? "main"}
                disabled={busy}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="direct-folder">Folder</FieldLabel>
              <Input
                id="direct-folder"
                name="folder"
                placeholder="Root"
                defaultValue={listing?.source.path}
                disabled={busy}
              />
            </Field>
          </div>
          <Button
            data-command="githubBrowse"
            className="self-start"
            disabled={busy}
            type="submit"
          >
            {busy && <Spinner data-icon="inline-start" />}Browse files
          </Button>
        </FieldGroup>
      </form>
      <FieldError>{error}</FieldError>
      {listing && (
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm font-medium wrap-anywhere">
            <GithubLink source={listing.source}>
              {listing.source.repository}
            </GithubLink>{" "}
            · {listing.source.branch} ·{" "}
            <GithubLink
              source={listing.source}
              path={listing.source.path}
              folder
              current
            >
              /{listing.source.path || "root"}
            </GithubLink>
          </h2>
          {listing.files.length ? (
            <ul className="flex max-h-[50svh] flex-col gap-1 overflow-y-auto">
              {listing.files.map((path) => (
                <li key={path} className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    className="min-w-0 flex-1 justify-start"
                    disabled={busy}
                    title={path}
                    onClick={() => open({ ...listing.source, path })}
                  >
                    <FileTextIcon data-icon="inline-start" />
                    <span className="truncate">{path}</span>
                  </Button>
                  <GithubLink source={listing.source} path={path} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No Markdown files</EmptyTitle>
                <EmptyDescription>
                  Choose another folder or add a Markdown file on GitHub.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}

function MarkdownEditor({
  file,
  canPublish,
  close,
}: {
  file: FileState;
  canPublish: boolean;
  close: () => void;
}) {
  const { source, key, draft } = file;
  const [remote, setRemote] = useState(file.remote);
  const [markdown, setMarkdown] = useState(draft?.markdown ?? remote.markdown);
  const latest = useRef(markdown);
  const [conflictBase, setConflictBase] = useState(
    draft && draft.sha !== remote.sha ? draft.sha : undefined,
  );
  const conflict = conflictBase !== undefined;
  const [autosave, setAutosave] = useState(false);
  const [busy, setBusy] = useState<"save" | "read" | null>(null);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const dirty = markdown !== remote.markdown || conflict;

  function edit(value: string) {
    // Textarea normalizes newlines to LF. Retain a file's uniform CRLF convention.
    const text =
      remote.markdown.includes("\r\n") && !/(^|[^\r])\n/.test(remote.markdown)
        ? value.replaceAll("\n", "\r\n")
        : value;
    latest.current = text;
    setMarkdown(text);
    setStorageError(
      !saveDraft(
        key,
        text === remote.markdown && !conflict && busy !== "save"
          ? undefined
          : { sha: conflictBase ?? remote.sha, markdown: text },
      ),
    );
  }

  async function save() {
    if (busy || !canPublish || !dirty || conflict) return;
    setBusy("save");
    setError("");
    try {
      const { sha } = await request<{ sha: string }>(source, "save", {
        sha: remote.sha,
        markdown,
      });
      setRemote({ sha, markdown });
      // A later edit made during the request belongs on top of the new SHA.
      setStorageError(
        !saveDraft(
          key,
          latest.current === markdown
            ? undefined
            : { sha, markdown: latest.current },
        ),
      );
    } catch (e) {
      setAutosave(false);
      if (e instanceof Conflict) setConflictBase(remote.sha);
      else
        setError(
          e instanceof DirectError
            ? e.message
            : "Save could not be confirmed. Check publisher access and the branch on GitHub before retrying.",
        );
    } finally {
      setBusy(null);
    }
  }

  async function refresh(discard = false) {
    if (busy || (!discard && dirty)) return;
    setBusy("read");
    setError("");
    try {
      const fresh = await request<Revision>(source, "read");
      // Never replace an edit made while an incoming refresh was in flight.
      if (latest.current !== markdown) return;
      latest.current = fresh.markdown;
      setRemote(fresh);
      setMarkdown(fresh.markdown);
      setConflictBase(undefined);
      if (discard) setStorageError(!saveDraft(key));
    } catch (e) {
      setAutosave(false);
      setError(
        e instanceof DirectError
          ? e.message
          : "Could not refresh from GitHub. Your text is unchanged.",
      );
    } finally {
      setBusy(null);
    }
  }

  const sync = useEffectEvent(() => {
    if (!autosave || busy || confirm || conflict) return;
    if (dirty) void save();
    else if (!document.hidden) void refresh();
  });

  useEffect(() => {
    if (!autosave || busy || confirm || conflict) return;
    if (dirty) {
      const timer = window.setTimeout(() => sync(), 3000);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setInterval(() => sync(), 30000);
    return () => window.clearInterval(timer);
  }, [autosave, busy, confirm, conflict, dirty, markdown]);

  useEffect(() => {
    if (!dirty && busy !== "save") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
    link.download = source.path.split("/").pop()!;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label="GitHub file">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          size="sm"
          variant="ghost"
          data-command="githubBack"
          onClick={close}
          disabled={dirty || !!busy}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          Back to files
        </Button>
        <span className="text-sm text-muted-foreground" role="status">
          {busy === "save"
            ? "Saving to GitHub…"
            : busy
              ? "Refreshing…"
              : dirty
                ? "Unsaved draft"
                : "Up to date with GitHub"}
        </span>
      </div>
      <div className="flex flex-col gap-1 wrap-anywhere">
        <p className="text-sm text-muted-foreground">
          <GithubLink source={source}>{source.repository}</GithubLink> ·{" "}
          {source.branch}
        </p>
        <h2 className="font-medium">
          <GithubLink source={source} path={source.path} current>
            {source.path}
          </GithubLink>
        </h2>
      </div>
      <Field>
        <FieldLabel htmlFor="direct-markdown">Markdown</FieldLabel>
        <Textarea
          id="direct-markdown"
          value={markdown}
          onChange={(event) => edit(event.currentTarget.value)}
          readOnly={!canPublish}
          autoComplete="off"
          spellCheck={false}
          className="max-h-[65svh] min-h-[35svh] font-mono leading-relaxed"
        />
        <FieldDescription>
          {canPublish
            ? "Unsent drafts stay in this browser tab. Reopen the file here after a reload to recover your draft. Save or download it before closing the tab."
            : "Read only. Connect the publisher to edit this file."}
        </FieldDescription>
      </Field>
      {storageError && (
        <FieldError>
          Browser storage is unavailable. Download your text before leaving.
          Stored drafts may need to be cleared manually.
        </FieldError>
      )}
      {conflict && (
        <FieldError>
          File changed on GitHub. Download your draft before discarding it, then
          reapply your edits to the latest version.
        </FieldError>
      )}
      <FieldError>{error}</FieldError>
      {canPublish && (
        <Field>
          <FieldLabel>
            <input
              type="checkbox"
              className="size-4"
              data-command="githubAutosave"
              checked={autosave}
              disabled={conflict}
              onChange={(event) => setAutosave(event.currentTarget.checked)}
            />
            Autosave to GitHub
          </FieldLabel>
          <FieldDescription>
            Commit directly to{" "}
            <strong className="wrap-anywhere">{source.branch}</strong> after
            three seconds without typing. Check for updates every 30 seconds
            while this file is visible and has no pending edits.
          </FieldDescription>
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {canPublish && (
          <Button
            disabled={!dirty || !!busy || conflict}
            data-command="githubSave"
            onClick={() => save()}
          >
            <GitCommitHorizontalIcon data-icon="inline-start" />
            Save to GitHub
          </Button>
        )}
        {!dirty && (
          <Button
            variant="outline"
            disabled={!!busy}
            data-command="githubRefresh"
            onClick={() => refresh()}
          >
            <RefreshCwIcon data-icon="inline-start" />
            Refresh from GitHub
          </Button>
        )}
        <Button
          variant="outline"
          data-command="githubDownload"
          onClick={download}
        >
          <DownloadIcon data-icon="inline-start" />
          {dirty ? "Download draft" : "Download file"}
        </Button>
        {dirty && (
          <AlertDialog open={confirm} onOpenChange={setConfirm}>
            <AlertDialogTrigger
              disabled={!!busy}
              render={<Button data-command="githubDiscard" variant="ghost" />}
            >
              Discard draft
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
                <AlertDialogDescription>
                  Reload the current version from GitHub and remove your unsaved
                  edits from this tab.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setConfirm(false);
                    void refresh(true);
                  }}
                >
                  Discard and reload
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
    </section>
  );
}
