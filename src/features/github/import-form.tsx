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
import { importGithubAction } from "./actions";

export function GithubImportForm({ workspaceId }: { workspaceId: string }) {
  const [result, action, pending] = useActionState(
    importGithubAction.bind(null, workspaceId),
    null,
  );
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
    <form action={action}>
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
                  ? "The file on GitHub has changed since import."
                  : "The GitHub file still matches the original import."}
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
  );
}
