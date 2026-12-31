"use server";

import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { clearGithubToken, getGithubToken } from "@/lib/github/auth";
import { GitHubImportError, readGithubMarkdown } from "@/lib/github/import";
import { canImportRepository, importRepositoryFile } from "@/lib/github/source";
import { compareMarkdown, type ChangeBlock } from "@/features/history/compare";

export type ImportState =
  | {
      error: string;
    }
  | {
      documentId: string;
      title: string;
      upstreamChanged: boolean;
      changes: ChangeBlock[] | null;
    }
  | null;

export async function disconnectGithub() {
  await clearGithubToken();
  redirect("/app");
}

export async function importGithubAction(
  workspaceId: string,
  _previous: ImportState,
  form: FormData,
): Promise<ImportState> {
  const { userId } = await getWorkspaceContext();
  let documentId: string;
  try {
    if (!(await canImportRepository(userId, workspaceId))) {
      return {
        error: "Only the workspace owner can import a repository file.",
      };
    }
    const token = await getGithubToken(userId, workspaceId);
    if (!token)
      return { error: "GitHub access expired. Reload and reconnect GitHub." };
    const value = (name: string) => {
      const item = form.get(name);
      return typeof item === "string" ? item.trim() : "";
    };
    const file = await readGithubMarkdown(token, {
      repository: value("repository"),
      path: value("path"),
      branch: value("branch") || undefined,
    });
    const result = await importRepositoryFile(userId, workspaceId, file);
    if (!result)
      return { error: "Workspace access changed. Reload to continue." };
    if (!result.created) {
      return {
        documentId: result.documentId,
        title: result.title,
        upstreamChanged: result.upstreamChanged,
        changes: compareMarkdown(file.contentMd, result.local),
      };
    }
    documentId = result.documentId;
  } catch (error) {
    return {
      error:
        error instanceof GitHubImportError
          ? error.message
          : "Could not finish the import. Check the workspace before retrying.",
    };
  }
  redirect("/app/doc/" + documentId);
}
