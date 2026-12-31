"use client";

import { GitBranchIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createDocumentAction } from "@/features/documents/actions";
import { ImportMarkdown } from "@/features/documents/import-markdown";

export function WorkspaceStart({
  workspaceId,
  githubEnabled,
}: {
  workspaceId: string;
  githubEnabled: boolean;
}) {
  const router = useRouter();
  const [creating, startCreation] = useTransition();

  function create() {
    startCreation(async () => {
      try {
        const result = await createDocumentAction(workspaceId);
        if (result.ok) router.push(`/app/doc/${result.documentId}`);
        else toast.error(result.error);
      } catch {
        toast.error(
          "Check the workspace before trying to create another document.",
        );
      }
    });
  }

  return (
    <>
      <div className="flex flex-wrap justify-center gap-2">
        <Button disabled={creating} onClick={create}>
          {creating ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <PlusIcon data-icon="inline-start" />
          )}
          Create document
        </Button>
        <ImportMarkdown workspaceId={workspaceId} trigger="button" />
      </div>
      {githubEnabled && (
        <Button
          nativeButton={false}
          variant="link"
          render={<a href={`/app/github?workspaceId=${workspaceId}`} />}
        >
          <GitBranchIcon data-icon="inline-start" />
          Import from GitHub
        </Button>
      )}
    </>
  );
}
