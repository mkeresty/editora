"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  importGithubAction,
  publishGithubAction,
  type ImportState,
} from "./actions";

export function GithubImportForm({ workspaceId }: { workspaceId: string }) {
  const [result, action, pending] = useActionState(
    importGithubAction.bind(null, workspaceId),
    null,
  );
  const [edited, setEdited] = useState(false);
  const [fields, setFields] = useState({
    repository: "",
    branch: "",
    path: "",
  });
  function field(name: keyof typeof fields) {
    return {
      id: name,
      name,
      value: fields[name],
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        setFields({ ...fields, [name]: event.target.value }),
    };
  }
  return (
    <>
      <form
        action={action}
        onChange={() => setEdited(true)}
        onSubmit={() => setEdited(false)}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="repository">Repository</FieldLabel>
            <Input
              {...field("repository")}
              placeholder="owner/repository"
              required
              maxLength={140}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="branch">Branch</FieldLabel>
            <Input
              {...field("branch")}
              placeholder="Default branch"
              maxLength={255}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="path">Markdown file</FieldLabel>
            <Input
              {...field("path")}
              placeholder="docs/getting-started.md"
              required
              maxLength={1024}
            />
            <FieldDescription>
              Enter the exact path from the repository root. Files can be up to
              512 KiB.
            </FieldDescription>
          </Field>
          <Button type="submit" disabled={pending}>
            {pending && <Spinner />}
            {pending ? "Reading file…" : "Import or compare"}
          </Button>
          {result &&
            !edited &&
            !pending &&
            ("error" in result ? (
              <FieldError>{result.error}</FieldError>
            ) : (
              <section className="space-y-3 text-sm" aria-live="polite">
                <p>
                  This file is already linked to{" "}
                  <Link
                    className="underline"
                    href={"/app/doc/" + result.documentId}
                  >
                    {result.title}
                  </Link>
                  . Your draft is unchanged.
                </p>
                <p>
                  {result.upstreamChanged
                    ? "The file on GitHub has changed since the last import or commit. Compare and reconcile the changes on GitHub before publishing."
                    : "The GitHub file still matches the last import or commit."}
                </p>
                {result.changes === null ? (
                  <p>The change is too large to preview.</p>
                ) : !result.changes.length ? (
                  <p>The saved draft matches GitHub.</p>
                ) : (
                  <>
                    <h2 className="font-medium">
                      GitHub (−) and saved draft (+)
                    </h2>
                    <div
                      className="max-h-72 overflow-auto rounded-lg border bg-background py-2 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere"
                      tabIndex={0}
                    >
                      {result.changes.map(({ kind, text }, index) => (
                        <div
                          key={index}
                          className={cn(
                            "px-2",
                            kind === "added" &&
                              "bg-accent text-accent-foreground",
                            kind === "removed" && "bg-destructive/10",
                            kind === "omitted" && "text-muted-foreground",
                          )}
                        >
                          {kind === "added"
                            ? "+ "
                            : kind === "removed"
                              ? "− "
                              : "  "}
                          {text}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>
            ))}
        </FieldGroup>
      </form>
      {!pending && !edited && result && "review" in result && result.review && (
        <PublishForm
          key={result.review.receipt}
          workspaceId={workspaceId}
          review={result.review}
        />
      )}
    </>
  );
}

function PublishForm({
  workspaceId,
  review,
}: {
  workspaceId: string;
  review: NonNullable<Extract<ImportState, { documentId: string }>["review"]>;
}) {
  const [result, action, pending] = useActionState(
    publishGithubAction.bind(null, workspaceId),
    null,
  );
  if (result)
    return "error" in result ? (
      <FieldError>{result.error}</FieldError>
    ) : (
      <p role="status" className="text-sm">
        Committed to GitHub.{" "}
        <a
          className="underline"
          href={`https://github.com/${review.repository}/commit/${result.commit}`}
        >
          View commit {result.commit.slice(0, 7)}
        </a>
      </p>
    );
  return (
    <form action={action}>
      <FieldGroup>
        <input type="hidden" name="receipt" value={review.receipt} />
        <section className="flex flex-col gap-2 text-sm wrap-anywhere">
          <h2 className="font-medium">Commit the saved draft</h2>
          <p>
            Update <strong>{review.path}</strong> on branch{" "}
            <strong>{review.branch}</strong> in{" "}
            <strong>{review.repository}</strong> at{" "}
            {review.commitSha.slice(0, 7)}.
          </p>
          <p>
            GitHub will receive the full Markdown as plaintext. Anyone with
            repository access can read it in the commit history. Unsaved edits
            are excluded.
          </p>
        </section>
        <Field orientation="horizontal">
          <input
            type="checkbox"
            id="approve-publish"
            name="approve"
            value="yes"
            required
            disabled={pending}
          />
          <FieldLabel htmlFor="approve-publish">
            I reviewed the saved Markdown and approve publishing it to GitHub
          </FieldLabel>
        </Field>
        <Button type="submit" disabled={pending}>
          {pending && <Spinner />}
          {pending ? "Committing…" : "Commit to GitHub"}
        </Button>
      </FieldGroup>
    </form>
  );
}
