"use client";

import { diffWordsWithSpace } from "diff";
import { useId, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";
import { compareMarkdown } from "@/features/history/compare";
import { cn } from "@/lib/utils";
import { resolveConflictAction, reviewConflictAction } from "./sync-actions";

type Versions = Extract<
  Awaited<ReturnType<typeof reviewConflictAction>>,
  { ok: true }
>;

// Refine short replacements without making large documents costly to review.
function highlight(local: string, remote: string) {
  const changes = compareMarkdown(local, remote);
  if (!changes) return null;
  let budget = 10_000;
  return changes.map(({ kind, text }, i) => {
    if (kind !== "added" && kind !== "removed") return { kind, text };
    const other = changes[kind === "removed" ? i + 1 : i - 1];
    if (other?.kind === (kind === "added" ? "removed" : "added")) {
      budget -= text.length + other.text.length;
      if (budget >= 0) {
        const words = diffWordsWithSpace(other.text, text, {
          maxEditLength: 100,
          timeout: 5,
        });
        if (words?.some((part) => part.added)) {
          return {
            kind,
            text: words.map((part, j) =>
              part.removed ? null : part.added ? (
                <mark
                  key={j}
                  className="bg-accent font-semibold text-accent-foreground"
                >
                  {part.value}
                </mark>
              ) : (
                part.value
              ),
            ),
          };
        }
      }
    }
    return {
      kind,
      text: (
        <mark className="bg-accent font-semibold text-accent-foreground">
          {text || "↵"}
        </mark>
      ),
    };
  });
}

function Version({
  name,
  text,
  changes,
  disabled,
  choose,
}: {
  name: "Editora" | "GitHub";
  text: string;
  changes: ReturnType<typeof highlight>;
  disabled: boolean;
  choose: () => void;
}) {
  const side = name === "Editora" ? "removed" : "added";
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-muted/40 p-2">
        <h5 className="font-medium">{name}</h5>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={choose}
          disabled={disabled}
        >
          Use {name}
        </Button>
      </div>
      <div
        role="region"
        tabIndex={0}
        aria-label={name + " version"}
        className="max-h-60 overflow-auto py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
      >
        {!text ? (
          <span className="px-2 font-sans text-muted-foreground">
            Empty file
          </span>
        ) : !changes ? (
          <div className="px-2">{text}</div>
        ) : (
          changes.map(({ kind, text }, index) =>
            kind === side || kind === "context" || kind === "omitted" ? (
              <div
                key={index}
                className={cn(
                  "min-h-lh px-2",
                  kind === "omitted" &&
                    "font-sans text-muted-foreground italic",
                )}
              >
                {kind === side && <span className="sr-only">Difference: </span>}
                {text}
              </div>
            ) : null,
          )
        )}
      </div>
    </div>
  );
}

export function ConflictReview({
  workspaceId,
  folderId,
  conflicts,
  reviewable,
}: {
  workspaceId: string;
  folderId: string;
  conflicts: string[];
  reviewable: string[];
}) {
  const router = useRouter();
  const id = useId();
  const [path, setPath] = useState<string>();
  const [versions, setVersions] = useState<Versions>();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [reloaded, setReloaded] = useState(false);
  const [pending, start] = useTransition();
  const changes = useMemo(
    () => versions && highlight(versions.local, versions.remote),
    [versions],
  );
  const tooLarge = new TextEncoder().encode(draft).length > MAX_MARKDOWN_BYTES;

  function load(file: string) {
    setPath(file);
    setError("");
    start(async () => {
      try {
        const result = await reviewConflictAction(workspaceId, folderId, file);
        if (!result.ok) return setError(result.error);
        // Keep the draft, including an intentionally empty resolution, on reload.
        if (!versions) setDraft(result.local);
        setReloaded(Boolean(versions));
        setVersions(result);
      } catch {
        setError("Could not load the latest versions. Try again.");
      }
    });
  }

  function close() {
    setPath(undefined);
    setVersions(undefined);
    setDraft("");
    setError("");
    setReloaded(false);
    router.refresh();
  }

  function apply() {
    if (!path || !versions || pending || error || tooLarge) return;
    start(async () => {
      try {
        const result = await resolveConflictAction(
          workspaceId,
          folderId,
          path,
          versions.revision,
          draft,
        );
        if (!result.ok) return setError(result.error);
        toast.success("Resolution saved. Automatic sync will resume.", {
          position: "top-center",
        });
        close();
      } catch {
        setError(
          "Could not confirm the resolution. Check both versions before trying again.",
        );
      }
    });
  }

  if (!path) {
    if (!conflicts.length) return null;
    return (
      <div className="flex flex-col gap-1">
        <h4 className="font-medium">Needs review</h4>
        <ul className="max-h-60 divide-y overflow-auto">
          {conflicts.map((file) => (
            <li
              key={file}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="wrap-anywhere text-muted-foreground">
                {file}
              </span>
              {reviewable.includes(file) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => load(file)}
                >
                  Review conflict
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Check for a missing file or another note using this path.
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section
      className="@container flex min-w-0 flex-col gap-3 border-t pt-3"
      aria-busy={pending}
      aria-labelledby={id}
    >
      <h4 id={id} className="font-medium wrap-anywhere">
        Resolve conflict · {path}
      </h4>
      {versions && (
        <>
          {versions.problem && (
            <p className="font-medium wrap-anywhere">{versions.problem}</p>
          )}
          <p className="text-muted-foreground">
            {changes === null
              ? "This change is too large to highlight. Both files are shown in full."
              : "Differences are highlighted. Choose a version or combine the edits below."}
          </p>
          <div className="grid min-w-0 gap-2 @md:grid-cols-2">
            {(["Editora", "GitHub"] as const).map((name) => {
              const text =
                name === "Editora" ? versions.local : versions.remote;
              return (
                <Version
                  key={name}
                  name={name}
                  text={text}
                  changes={changes ?? null}
                  disabled={pending}
                  choose={() => {
                    setDraft(text);
                    setReloaded(false);
                  }}
                />
              );
            })}
          </div>
          <Field data-invalid={tooLarge}>
            <FieldLabel htmlFor={id + "-draft"}>Resolved Markdown</FieldLabel>
            <Textarea
              id={id + "-draft"}
              className="max-h-80 min-h-36 font-mono"
              spellCheck={false}
              readOnly={pending}
              aria-invalid={tooLarge}
              aria-describedby={id + "-help"}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setReloaded(false);
              }}
            />
            {tooLarge && (
              <FieldError>Keep the resolution at or below 512 KiB.</FieldError>
            )}
            <FieldDescription id={id + "-help"}>
              Applying updates the shared note and syncs it to GitHub. Both
              previous versions stay in history.
            </FieldDescription>
          </Field>
          <p role="status" className="text-xs text-muted-foreground">
            {reloaded
              ? "Versions refreshed. Check your preserved draft before applying."
              : draft === versions.remote
                ? "Using GitHub’s version."
                : draft === versions.local
                  ? "Using Editora’s version."
                  : "Using your edited version."}
          </p>
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <div className="flex flex-wrap items-center gap-2">
        {pending && <Spinner />}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={close}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => load(path)}
        >
          Reload versions
        </Button>
        {versions && (
          <Button
            type="button"
            size="sm"
            disabled={pending || Boolean(error) || tooLarge}
            onClick={apply}
          >
            Apply resolution
          </Button>
        )}
      </div>
    </section>
  );
}
