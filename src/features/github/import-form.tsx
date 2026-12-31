"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import {
  importGithubAction,
  prepareGithubFileAction,
  publishGithubAction,
  type ImportState,
  type NewFileState,
} from "./actions";

type Note = { id: string; title: string };

export function GithubImportForm({
  workspaceId,
  notes,
  initial,
  newFile = false,
}: {
  workspaceId: string;
  notes?: Note[];
  newFile?: boolean;
  initial?: { repository: string; branch: string; path: string };
}) {
  const [create, setCreate] = useState(newFile);
  const [documentId, setDocumentId] = useState("");
  const [preview, prepare, preparing] = useActionState(
    prepareGithubFileAction.bind(null, workspaceId),
    null,
  );
  const [comparison, compare, comparing] = useActionState(
    importGithubAction.bind(null, workspaceId),
    null,
  );
  const pending = comparing || preparing;
  const result: NewFileState | ImportState = create ? preview : comparison;
  const noteAvailable = notes?.some((note) => note.id === documentId);
  const titles = new Map<string, number>();
  for (const note of notes ?? []) {
    const title = note.title || "Untitled";
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const [edited, setEdited] = useState(false);
  const [fields, setFields] = useState(
    initial ?? {
      repository: "",
      branch: "",
      path: "",
    },
  );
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
      {notes && (
        <ToggleGroup
          aria-label="GitHub action"
          variant="outline"
          spacing={0}
          disabled={pending}
          value={[create ? "create" : "import"]}
          onValueChange={([value]) => {
            if (!value) return;
            setCreate(value === "create");
            setEdited(true);
          }}
        >
          <ToggleGroupItem data-command="githubImport" value="import">
            Import existing
          </ToggleGroupItem>
          <ToggleGroupItem data-command="githubPublish" value="create">
            Publish new file
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      {create && !notes?.length ? (
        <Empty role="status">
          <EmptyHeader>
            <EmptyTitle>No unlinked notes</EmptyTitle>
            <EmptyDescription>
              <Link href="/app">Create a note</Link> in this workspace or choose
              Import existing to compare a linked file.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <form
          action={create ? prepare : compare}
          onChange={() => setEdited(true)}
          onSubmit={() => setEdited(false)}
        >
          <FieldGroup>
            {create && (
              <Field>
                <FieldLabel htmlFor="documentId">Workspace note</FieldLabel>
                <select
                  className="h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
                  id="documentId"
                  name="documentId"
                  value={noteAvailable ? documentId : ""}
                  onChange={(event) => setDocumentId(event.target.value)}
                  required
                >
                  <option value="" disabled>
                    Choose a note
                  </option>
                  {notes?.map((note) => {
                    const title = note.title || "Untitled";
                    return (
                      <option key={note.id} value={note.id}>
                        {titles.get(title) === 1
                          ? title
                          : title + " (" + note.id.slice(0, 8) + ")"}
                      </option>
                    );
                  })}
                </select>
                <FieldDescription>
                  Only notes without a GitHub file are listed.
                </FieldDescription>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="repository">Repository</FieldLabel>
              <Input
                data-command={notes ? undefined : "githubImport"}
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
                {create
                  ? "Include the folders and filename, such as notes/design/overview.md. Existing files cannot be overwritten."
                  : "Enter the exact path from the repository root. Files can be up to 512 KiB."}
              </FieldDescription>
            </Field>
            <Button data-command={create ? "githubPreview" : "githubCompare"} type="submit" disabled={pending}>
              {pending && <Spinner />}
              {create
                ? preparing
                  ? "Checking path…"
                  : "Preview new file"
                : comparing
                  ? "Reading file…"
                  : "Import or compare"}
            </Button>
            {result &&
              (!create || noteAvailable) &&
              !edited &&
              !pending &&
              ("error" in result ? (
                <FieldError>{result.error}</FieldError>
              ) : "contentMd" in result ? (
                <section
                  className="flex flex-col gap-2 text-sm"
                  aria-live="polite"
                >
                  <h2 className="font-medium">Saved Markdown</h2>
                  <Link
                    className="underline wrap-anywhere"
                    href={"/app/doc/" + documentId}
                  >
                    {result.title || "Untitled"}
                  </Link>
                  <pre
                    className="max-h-72 overflow-auto rounded-lg border bg-background p-2 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere"
                    tabIndex={0}
                  >
                    {result.contentMd}
                  </pre>
                </section>
              ) : (
                <section
                  className="flex flex-col gap-3 text-sm"
                  aria-live="polite"
                >
                  <p>
                    This file is already linked to{" "}
                    <Link
                      className="underline"
                      href={"/app/doc/" + result.documentId}
                    >
                      {result.title}
                    </Link>
                    . Your draft is unchanged.{" "}
                    <GithubLink
                      source={result.source}
                      path={result.source.path}
                    >
                      View file on GitHub
                    </GithubLink>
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
      )}
      {!pending && !edited && result && "review" in result && result.review && (
        <PublishForm
          key={result.review.receipt}
          workspaceId={workspaceId}
          review={result.review}
          create={create}
        />
      )}
    </>
  );
}

function PublishForm({
  workspaceId,
  review,
  create,
}: {
  workspaceId: string;
  create: boolean;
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
        {create && (
          <>
            The note now links to{" "}
            <GithubLink source={review} path={review.path}>
              {review.repository}/{review.path}
            </GithubLink>{" "}
            on <strong className="wrap-anywhere">{review.branch}</strong>.{" "}
          </>
        )}
        <a
          className="underline"
          target="_blank"
          rel="noopener noreferrer"
          data-command="githubCommit"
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
            {create ? "Create" : "Update"} <strong>{review.path}</strong> on
            branch <strong>{review.branch}</strong> in{" "}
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
            data-command="githubReview"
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
