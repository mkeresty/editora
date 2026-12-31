"use client";

import { HistoryIcon, RotateCcwIcon, SaveIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  DocumentState,
  VersionDetail,
  VersionPage,
} from "@/lib/history/types";
import { cn } from "@/lib/utils";
import {
  createCheckpointAction,
  getVersionAction,
  listVersionsAction,
} from "./actions";
import { compareMarkdown, sameDocument } from "./compare";

type HistoryProps = {
  documentId: string;
  canEdit: boolean;
  canRestore: boolean;
  current: DocumentState;
  onRestore: (version: DocumentState, expected: DocumentState) => boolean;
  onOpenChange?: (open: boolean) => void;
};

const unavailable =
  "Could not reach version history. Check your connection and try again.";

export function HistoryDialog(props: HistoryProps) {
  const [open, setOpen] = useState(false);
  function changeOpen(next: boolean) {
    props.onOpenChange?.(next);
    setOpen(next);
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            data-command="history"
            aria-label="Version history"
            title="Version history"
          />
        }
      >
        <HistoryIcon />
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            Compare saved versions with the current document.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <HistoryPanel
            key={props.documentId}
            {...props}
            onClose={() => changeOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function HistoryPanel({
  documentId,
  canEdit,
  canRestore,
  current,
  onRestore,
  onClose,
}: HistoryProps & { onClose: () => void }) {
  const [page, setPage] = useState<VersionPage | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<
    "checkpoint" | "restore" | "more" | null
  >(null);
  const [expected, setExpected] = useState<DocumentState | null>(null);
  const mounted = useRef(false);
  const versionId = selectedId ?? page?.versions[0]?.id;
  const version = detail?.id === versionId ? detail : null;

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void listVersionsAction(documentId)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setPage(result);
        else setError(result.error);
      })
      .catch(() => {
        if (!cancelled) setError(unavailable);
      });
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, [documentId, revision]);

  useEffect(() => {
    if (!versionId) return;
    let cancelled = false;
    void getVersionAction(documentId, versionId)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setDetail(result.version);
        else setError(result.error);
      })
      .catch(() => {
        if (!cancelled) setError(unavailable);
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, versionId, revision]);

  function refresh() {
    setError(undefined);
    setPage(null);
    setSelectedId(undefined);
    setDetail(null);
    setRevision((value) => value + 1);
  }

  async function loadMore() {
    if (pending || !page?.hasMore) return;
    setPending("more");
    setError(undefined);
    try {
      const result = await listVersionsAction(
        documentId,
        page.versions.at(-1)?.versionNumber,
      );
      if (result.ok)
        setPage({
          hasMore: result.hasMore,
          versions: [...page.versions, ...result.versions],
        });
      else setError(result.error);
    } catch {
      setError(unavailable);
    } finally {
      setPending(null);
    }
  }

  async function checkpoint(restore: boolean) {
    if (pending || !canEdit || !canRestore) return;
    const baseline = restore ? expected : current;
    if (
      !baseline ||
      (restore && (!version || !sameDocument(current, baseline)))
    )
      return;
    setPending(restore ? "restore" : "checkpoint");
    setError(undefined);
    try {
      // The server compares the exact persisted draft before recording it.
      // Recheck the live editor after the round trip, before changing content.
      const result = await createCheckpointAction(documentId, baseline);
      if (!mounted.current) return;
      if (!result.ok) {
        setError(result.error);
      } else if (restore && version) {
        if (
          !onRestore(
            { title: version.title, contentMd: version.contentMd },
            baseline,
          )
        ) {
          setError(
            "The document changed. Review the latest differences before restoring.",
          );
          return;
        }
        onClose();
        toast.success(
          `Applied version ${version.versionNumber} to the editor.`,
        );
      } else {
        toast.success(`Checkpoint saved as version ${result.versionNumber}.`);
        refresh();
      }
    } catch {
      setError(unavailable);
    } finally {
      setPending(null);
      setExpected(null);
    }
  }

  const changedSinceConfirmation = expected && !sameDocument(expected, current);
  const canWrite = canEdit && canRestore && !pending;

  return (
    <>
      <div className="flex h-[min(30rem,54dvh)] min-h-0 min-w-0 flex-col gap-3 sm:flex-row">
        {page?.versions.length ? (
          <>
            <nav
              aria-label="Saved versions"
              className="flex max-w-full shrink-0 gap-1 overflow-auto p-1 sm:w-56 sm:flex-col"
            >
              {page.versions.map((item) => (
                <Button
                  key={item.id}
                  variant={item.id === versionId ? "secondary" : "ghost"}
                  aria-current={item.id === versionId ? "true" : undefined}
                  className="h-auto max-w-52 flex-col items-start gap-1 py-2 sm:w-full"
                  onClick={() => {
                    setSelectedId(item.id);
                    setError(undefined);
                  }}
                >
                  <span className="max-w-full truncate">
                    Version {item.versionNumber} · {item.authorName}
                  </span>
                  <time
                    className="text-xs text-muted-foreground"
                    dateTime={item.createdAt.toISOString()}
                  >
                    {item.createdAt.toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </Button>
              ))}
              {page.hasMore ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!pending}
                  onClick={() => void loadMore()}
                >
                  {pending === "more" ? (
                    <Spinner data-icon="inline-start" />
                  ) : null}
                  Load older versions
                </Button>
              ) : null}
            </nav>
            {version ? (
              <Preview key={version.id} version={version} current={current} />
            ) : !error ? (
              <Loading />
            ) : null}
          </>
        ) : page ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No saved versions yet</EmptyTitle>
              <EmptyDescription>
                {canEdit
                  ? "Save a checkpoint to keep the current draft."
                  : "Saved versions will appear here."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : !error ? (
          <Loading />
        ) : null}
      </div>
      <DialogFooter className="flex-wrap">
        {error ? (
          <div
            role="alert"
            className="mr-auto flex items-center gap-2 text-sm text-destructive"
          >
            {error}
            <Button
              variant="outline"
              size="sm"
              onClick={refresh}
              disabled={!!pending}
            >
              Reload
            </Button>
          </div>
        ) : canEdit && !canRestore ? (
          <p
            role="status"
            className="mr-auto self-center text-xs text-muted-foreground"
          >
            Return to write mode and wait for changes to sync.
          </p>
        ) : null}
        {canEdit ? (
          <>
            <Button
              variant="outline"
              disabled={!canWrite}
              onClick={() => void checkpoint(false)}
            >
              {pending === "checkpoint" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              Save checkpoint
            </Button>
            <Button
              disabled={!canWrite || !version || sameDocument(version, current)}
              onClick={() => setExpected({ ...current })}
            >
              <RotateCcwIcon data-icon="inline-start" />
              Restore version
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        )}
      </DialogFooter>
      <AlertDialog
        open={!!expected}
        onOpenChange={(open) => {
          if (!open && !pending) setExpected(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Restore version {version?.versionNumber}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {changedSinceConfirmation || !canRestore
                ? "The document changed or is still syncing. Cancel and review the latest differences."
                : "We’ll save the current draft, then replace the shared title and Markdown. Everyone editing this document will see the change."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!canWrite || !!changedSinceConfirmation}
              onClick={() => void checkpoint(true)}
            >
              {pending === "restore" ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              Confirm restore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Loading() {
  return (
    <div
      role="status"
      className="flex flex-1 items-center justify-center gap-2 text-muted-foreground"
    >
      <Spinner /> Loading history…
    </div>
  );
}

function Preview({
  version,
  current,
}: {
  version: VersionDetail;
  current: DocumentState;
}) {
  const [showSource, setShowSource] = useState(false);
  const changes = useMemo(
    () => compareMarkdown(current.contentMd, version.contentMd),
    [current.contentMd, version.contentMd],
  );
  const renamed = version.title !== current.title;
  return (
    <section
      aria-label="Version preview"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate font-medium">{version.title}</h3>
        <ToggleGroup
          value={[showSource ? "source" : "changes"]}
          onValueChange={([next]) => {
            if (next) setShowSource(next === "source");
          }}
          aria-label="Version preview mode"
          variant="outline"
          size="sm"
          spacing={0}
        >
          <ToggleGroupItem value="changes">Changes</ToggleGroupItem>
          <ToggleGroupItem value="source">Markdown</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto rounded-lg border bg-background p-2 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere"
      >
        {showSource || !changes ? (
          <>
            {!showSource ? (
              <p className="mb-2 font-sans text-muted-foreground">
                Large change. Showing saved Markdown.
              </p>
            ) : null}
            {version.contentMd || "Empty document"}
          </>
        ) : (
          <>
            {renamed ? (
              <div className="mb-2">
                <div className="bg-destructive/10 px-2">
                  − Title · {current.title}
                </div>
                <div className="bg-accent px-2 text-accent-foreground">
                  + Title · {version.title}
                </div>
              </div>
            ) : null}
            {!renamed && !changes.length ? (
              <p className="p-2 font-sans text-muted-foreground">
                This version matches the current document.
              </p>
            ) : null}
            {changes.map(({ kind, text }, index) => (
              <div
                key={index}
                className={cn(
                  "flex gap-2 px-2",
                  kind === "added" && "bg-accent text-accent-foreground",
                  kind === "removed" && "bg-destructive/10",
                  kind === "omitted" && "bg-muted text-muted-foreground",
                )}
              >
                <span>
                  {kind === "added"
                    ? "+"
                    : kind === "removed"
                      ? "−"
                      : kind === "omitted"
                        ? "…"
                        : " "}
                </span>
                <span className="min-w-0">{text}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
