"use server";

import { revalidatePath } from "next/cache";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { getGithubToken } from "@/lib/github/auth";
import {
  canImportRepository,
  importDirectoryFiles,
  linkedDirectoryNotes,
} from "@/lib/github/source";
import {
  GitHubImportError,
  listGithubDirectory,
  readGithubMarkdown,
} from "@/lib/github/import";
import {
  connectGithubDirectory,
  disconnectGithubDirectory,
  listGithubDirectories,
  type GithubDirectory,
} from "@/lib/github/directories";

export type DirectoryState =
  | null
  | { error: string }
  | { disconnected: true }
  | {
      connection: GithubDirectory;
      files: string[];
      commitSha: string;
      linked?: { path: string; documentId: string }[];
      imported?: { path: string; documentId: string }[];
    };

export async function githubDirectoryAction(
  workspaceId: string,
  _previous: DirectoryState,
  form: FormData,
): Promise<DirectoryState> {
  const { userId } = await getWorkspaceContext();
  const field = (name: string) => {
    const values = form.getAll(name);
    if (!values.length) return "";
    if (values.length !== 1 || typeof values[0] !== "string")
      throw new GitHubImportError("Check the folder details and try again.");
    return values[0].trim();
  };
  try {
    if (!(await canImportRepository(userId, workspaceId)))
      return { error: "Only workspace owners can manage GitHub folders." };
    const intent = field("intent");
    const folderId = field("folderId");
    if (intent === "disconnect") {
      if (!(await disconnectGithubDirectory(userId, workspaceId, folderId)))
        return { error: "This folder is no longer connected." };
      revalidatePath("/app", "layout");
      return { disconnected: true };
    }
    const token = await getGithubToken(userId, workspaceId);
    if (!token)
      return { error: "GitHub access expired. Reconnect to browse files." };
    if (intent === "connect") {
      const name = field("name");
      if (!name || name.length > 120)
        return { error: "Enter a collection name up to 120 characters." };
      const remote = await listGithubDirectory(token, {
        repository: field("repository"),
        branch: field("branch") || undefined,
        directory: field("directory").replace(/\/+$/, ""),
      });
      const connection = await connectGithubDirectory(
        userId,
        workspaceId,
        name,
        remote,
      );
      revalidatePath("/app", "layout");
      return {
        connection,
        files: remote.files,
        commitSha: remote.commitSha,
        linked: await linkedDirectoryNotes(
          userId,
          workspaceId,
          connection,
          remote.files,
        ),
      };
    }
    if (intent !== "browse" && intent !== "import")
      return { error: "Choose a GitHub folder action." };
    const connection = (await listGithubDirectories(userId, workspaceId)).find(
      (entry) => entry.id === folderId,
    );
    if (!connection) return { error: "This folder is no longer connected." };
    const { repositoryId, repository, branch, directory, files, commitSha } =
      await listGithubDirectory(token, connection);
    if (
      repositoryId !== connection.repositoryId ||
      repository !== connection.repository ||
      branch !== connection.branch ||
      directory !== connection.directory
    )
      return {
        error:
          "The repository or directory changed. Check the connection before continuing.",
      };
    if (intent === "browse") {
      if (!(await canImportRepository(userId, workspaceId)))
        return { error: "Workspace access changed." };
      return {
        connection,
        files,
        commitSha,
        linked: await linkedDirectoryNotes(
          userId,
          workspaceId,
          connection,
          files,
        ),
      };
    }
    if (field("commitSha") !== commitSha)
      return {
        error:
          "The branch changed. Refresh the list and select the files again.",
      };
    const selected = form.getAll("path");
    if (
      !selected.length ||
      selected.length > 10 ||
      new Set(selected).size !== selected.length
    )
      return { error: "Choose one to ten different Markdown files." };
    const paths = selected.map((path) => {
      if (typeof path !== "string" || !files.includes(path))
        throw new GitHubImportError("Choose only files listed in this folder.");
      return path;
    });
    const drafts = [];
    // Bound concurrent requests even when importing a full selection. The database
    // transaction rejects the batch if any read came from a newer commit.
    for (let i = 0; i < paths.length; i += 3) {
      drafts.push(
        ...(await Promise.all(
          paths
            .slice(i, i + 3)
            .map((path) =>
              readGithubMarkdown(token, { repository, branch, path }),
            ),
        )),
      );
    }
    const imported = await importDirectoryFiles(
      userId,
      workspaceId,
      connection,
      commitSha,
      drafts,
    );
    revalidatePath("/app", "layout");
    return {
      connection,
      files,
      commitSha,
      imported,
      linked: await linkedDirectoryNotes(
        userId,
        workspaceId,
        connection,
        files,
      ),
    };
  } catch (error) {
    return {
      error:
        error instanceof GitHubImportError
          ? error.message
          : "Could not complete the GitHub folder request. Check your access and try again.",
    };
  }
}
