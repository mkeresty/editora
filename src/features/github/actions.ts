"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { clearGithubToken, getGithubToken } from "@/lib/github/auth";
import {
  GitHubImportError,
  inspectNewGithubPath,
  readGithubMarkdown,
} from "@/lib/github/import";
import {
  canImportRepository,
  importRepositoryFile,
  publishRepositoryFile,
  readUnlinkedNote,
} from "@/lib/github/source";
import { compareMarkdown, type ChangeBlock } from "@/features/history/compare";

import { readMarkdownFile } from "@/features/documents/markdown-file";
import { createReview } from "@/lib/github/publish";

export type ImportState =
  | {
      error: string;
    }
  | {
      documentId: string;
      title: string;
      source: { repository: string; branch: string; path: string };
      upstreamChanged: boolean;
      changes: ChangeBlock[] | null;
      review?: ReturnType<typeof createReview>;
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
      const changes = compareMarkdown(file.contentMd, result.local);
      const publisher =
        !result.upstreamChanged && changes?.length
          ? await getGithubToken(userId, workspaceId, true)
          : null;
      return {
        documentId: result.documentId,
        title: result.title,
        source: {
          repository: file.repository,
          branch: file.branch,
          path: file.path,
        },
        upstreamChanged: result.upstreamChanged,
        changes,
        ...(publisher
          ? {
              review: createReview(
                userId,
                workspaceId,
                result.documentId,
                publisher,
                file,
                result.local,
              ),
            }
          : {}),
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

export type NewFileState =
  | { error: string }
  | {
      title: string;
      contentMd: string;
      review: ReturnType<typeof createReview>;
    }
  | null;

export async function prepareGithubFileAction(
  workspaceId: string,
  _previous: NewFileState,
  form: FormData,
): Promise<NewFileState> {
  const { userId } = await getWorkspaceContext();
  try {
    const value = (name: string) => {
      const entries = form.getAll(name);
      if (
        entries.length > 1 ||
        (entries.length && typeof entries[0] !== "string")
      )
        throw new GitHubImportError(
          "Check the destination fields and try again.",
        );
      return typeof entries[0] === "string" ? entries[0].trim() : "";
    };
    const documentId = value("documentId");
    const input = {
      repository: value("repository"),
      branch: value("branch") || undefined,
      path: value("path"),
    };
    if (!(await canImportRepository(userId, workspaceId)))
      return { error: "Only the workspace owner can publish." };
    const reader = await getGithubToken(userId, workspaceId);
    const publisher = await getGithubToken(userId, workspaceId, true);
    if (!reader || !publisher)
      return {
        error: "Reconnect GitHub and the publisher to review this file.",
      };

    // Inspect the pinned tree using reader access. Publishing independently
    // checks the writer installation against this exact repository and head.
    const target = await inspectNewGithubPath(reader, input);
    const note = await readUnlinkedNote(userId, workspaceId, documentId);
    if (!note) return { error: "Choose an unlinked note in this workspace." };
    const file = new FormData();
    file.set(
      "file",
      new File([note.contentMd], target.path.split("/").at(-1)!),
    );
    const checked = await readMarkdownFile(file);
    if (!checked.ok) return { error: checked.error };
    if (checked.contentMd !== note.contentMd || !note.contentMd.trim())
      return {
        error: "Save some valid Markdown in the note before publishing.",
      };
    return {
      title: note.title,
      contentMd: note.contentMd,
      review: createReview(
        userId,
        workspaceId,
        documentId,
        publisher,
        target,
        note.contentMd,
      ),
    };
  } catch (error) {
    return {
      error:
        error instanceof GitHubImportError
          ? error.message
          : "Could not prepare a new GitHub file. Check the destination and try again.",
    };
  }
}

type PublishState = { error: string } | { commit: string } | null;

export async function publishGithubAction(
  workspaceId: string,
  _previous: PublishState,
  form: FormData,
): Promise<PublishState> {
  const { userId } = await getWorkspaceContext();
  const receipt = form.get("receipt");
  if (
    form.getAll("approve").length !== 1 ||
    form.get("approve") !== "yes" ||
    form.getAll("receipt").length !== 1 ||
    typeof receipt !== "string"
  )
    return { error: "Review and approve the saved draft before committing." };
  try {
    const publisher = await getGithubToken(userId, workspaceId, true);
    if (!publisher)
      return { error: "Reconnect the publisher and compare again." };
    const commit = await publishRepositoryFile(
      userId,
      workspaceId,
      publisher,
      receipt,
    );
    revalidatePath("/app/github");
    return { commit };
  } catch (error) {
    return {
      error:
        error instanceof GitHubImportError
          ? error.message
          : "Could not confirm publication. Check GitHub before comparing again.",
    };
  }
}
