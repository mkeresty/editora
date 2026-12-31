"use client";

import { useEffect, useState, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { recoverDraftAction } from "./recover-action";
import {
  importDraftKey,
  listDrafts,
  removeDraft,
  saveDraft,
  sealDraft,
  type Recovered,
} from "./local-drafts";

type Input = {
  userId: string;
  documentId: string;
  recoveryKey: string;
  editor: Editor;
  title: string;
  markdown?: string;
  pending: boolean;
  offline: boolean;
};

export function DraftRecovery({
  userId,
  documentId,
  recoveryKey,
  editor,
  title,
  markdown,
  pending,
  offline,
}: Input) {
  const scope = JSON.stringify([userId, documentId]);
  const [writer] = useState(
    () =>
      "editora-draft-" + crypto.getRandomValues(new Uint32Array(4)).join("-"),
  );
  const [drafts, setDrafts] = useState<Recovered[]>([]);
  const [state, setState] = useState<
    "idle" | "unavailable" | { title: string; markdown?: string }
  >("idle");
  const [open, setOpen] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [index, setIndex] = useState(0);
  const draft = drafts[index];
  const key = useRef<Promise<CryptoKey> | null>(null);
  const queue = useRef(Promise.resolve());
  const dirty = useRef(false);

  useEffect(() => {
    let active = true;
    let release: (() => void) | undefined;
    const lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    void navigator.locks?.request(writer, () => lock).catch(() => {});
    key.current = importDraftKey(recoveryKey);
    void key.current
      .then((k) => listDrafts(k, scope, writer))
      .then(({ found, unreadable }) => {
        if (!active) return;
        setDrafts(found);
        if (unreadable)
          toast.error("A local draft could not be unlocked on this device.");
      })
      .catch(() => {
        if (active) setState("unavailable");
      });
    return () => {
      active = false;
      release?.();
    };
  }, [scope, writer, recoveryKey]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    function enqueue(task: () => Promise<void>, result: "idle" | "local") {
      const current = ++generation;
      queue.current = queue.current
        .then(task)
        .then(() => {
          if (active && current === generation && !timer)
            setState(result === "local" ? { title, markdown } : "idle");
        })
        .catch(() => {
          if (active) setState("unavailable");
        });
    }
    function capture() {
      clearTimeout(timer);
      timer = undefined;
      if (editor.isDestroyed || !key.current) return;
      const draft = { title, contentMd: markdown ?? editor.getMarkdown() };
      const updated = Date.now();
      const imported = key.current;
      dirty.current = true;
      enqueue(
        async () =>
          saveDraft(
            await sealDraft(await imported, { scope, writer, updated }, draft),
          ),
        "local",
      );
    }
    function schedule() {
      // Rate-limit serialization of large rooms while keys repeat.
      if (!timer) {
        setState("idle");
        timer = setTimeout(capture, 150);
      }
    }
    function flush() {
      if (timer) capture();
    }
    if (pending) {
      capture();
      editor.on("update", schedule);
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", flush);
    } else if (dirty.current) {
      dirty.current = false;
      enqueue(() => removeDraft(scope, writer), "idle");
    }
    return () => {
      active = false;
      editor.off("update", schedule);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, [pending, editor, scope, writer, title, markdown]);

  async function finish(restore: boolean) {
    if (busy || !draft) return;
    setBusy(true);
    try {
      if (restore) {
        const id = await recoverDraftAction(
          userId,
          documentId,
          draft.title,
          draft.contentMd,
        );
        if (!id) {
          toast.error(
            "Could not create a copy. Check your access or copy the draft manually.",
          );
          return;
        }
        toast.success("Recovered a separate document in this workspace.", {
          action: {
            label: "Open",
            onClick: () => window.open("/app/doc/" + id, "_blank", "noopener"),
          },
        });
      }
      await removeDraft(scope, draft.writer, draft.updated);
      setDrafts(drafts.filter((d) => d !== draft));
      setOpen(false);
      setIndex(0);
      setDiscard(false);
    } catch {
      toast.error(
        "Could not confirm recovery. Check your workspace before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {pending &&
        offline &&
        typeof state === "object" &&
        state.title === title &&
        state.markdown === markdown && (
          <span role="status">Draft on device</span>
        )}
      {pending && state === "unavailable" && (
        <span role="status">
          Local recovery unavailable. Keep this tab open.
        </span>
      )}
      {draft && (
        <>
          <Button
            data-command="recoverDraft"
            size="xs"
            variant="outline"
            onClick={() => {
              setOpen(true);
              setDiscard(false);
            }}
          >
            Review local draft
          </Button>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (!busy) setOpen(next);
            }}
          >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Recover local draft</DialogTitle>
                <DialogDescription>
                  Saved on this device{" "}
                  {new Date(draft.updated).toLocaleString()}. Local drafts
                  expire after seven days. Restoring creates a new document
                  visible to this workspace. The original stays unchanged.
                </DialogDescription>
              </DialogHeader>
              {drafts.length > 1 && (
                <div className="flex items-center justify-between gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || index === 0}
                    onClick={() => {
                      setIndex(index - 1);
                      setDiscard(false);
                    }}
                  >
                    Previous
                  </Button>
                  {index + 1} of {drafts.length}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || index === drafts.length - 1}
                    onClick={() => {
                      setIndex(index + 1);
                      setDiscard(false);
                    }}
                  >
                    Next
                  </Button>
                </div>
              )}
              <strong className="wrap-anywhere">
                {draft.title || "Untitled"}
              </strong>
              <pre className="max-h-[35dvh] overflow-auto rounded-md bg-muted p-3 text-sm whitespace-pre-wrap wrap-anywhere">
                {draft.contentMd}
              </pre>
              <DialogFooter>
                {discard ? (
                  <>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDiscard(false)}
                    >
                      Keep draft
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={busy}
                      onClick={() => void finish(false)}
                    >
                      Confirm discard
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setDiscard(true)}
                    >
                      Discard
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(draft.contentMd);
                          toast.success("Markdown copied.");
                        } catch {
                          toast.error("Select and copy the Markdown manually.");
                        }
                      }}
                    >
                      Copy Markdown
                    </Button>
                    <Button disabled={busy} onClick={() => void finish(true)}>
                      Restore as copy
                    </Button>
                  </>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
