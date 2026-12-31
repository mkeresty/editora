"use client";

import { FileUpIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { importMarkdownAction } from "./import-action";
import { markdownFileError } from "./markdown-file";

export function useImportMarkdown(workspaceId: string) {
  const router = useRouter();

  async function upload(file: File) {
    const error = markdownFileError(file);
    if (error) return toast.error(error);

    const notice = toast.loading("Importing Markdown…");
    try {
      const form = new FormData();
      form.set("file", file);
      const result = await importMarkdownAction(workspaceId, form);
      if (!result.ok) return toast.error(result.error, { id: notice });
      toast.success(
        "Imported a new document. The original is in version history.",
        { id: notice },
      );
      router.push(`/app/doc/${result.documentId}`);
    } catch {
      toast.error(
        "Could not confirm the import. Check the workspace before retrying.",
        { id: notice },
      );
    }
  }

  function chooseFile() {
    // The menu unmounts while the native picker is open. Keep the input
    // outside the popup until the browser reports a choice or cancellation.
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.markdown";
    input.hidden = true;
    input.oncancel = () => input.remove();
    input.onchange = () => {
      const file = input.files?.[0];
      input.remove();
      if (file) void upload(file);
    };
    document.body.append(input);
    input.click();
  }

  return chooseFile;
}

export function ImportMarkdown({
  workspaceId,
  trigger = "menu",
}: {
  workspaceId: string;
  trigger?: "menu" | "button";
}) {
  const chooseFile = useImportMarkdown(workspaceId);
  if (trigger === "button") {
    return (
      <Button variant="outline" onClick={chooseFile}>
        <FileUpIcon data-icon="inline-start" />
        Import Markdown
      </Button>
    );
  }

  return (
    <DropdownMenuItem onClick={chooseFile}>
      <FileUpIcon />
      Import Markdown
    </DropdownMenuItem>
  );
}
