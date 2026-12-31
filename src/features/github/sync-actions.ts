"use server";
import { revalidatePath } from "next/cache";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { reviewGithubConflict, stopGithubSync } from "@/lib/github/sync";

export async function stopGithubSyncAction(
  workspaceId: string,
  folderId: string,
) {
  const { userId } = await getWorkspaceContext();
  await stopGithubSync(userId, workspaceId, folderId);
  revalidatePath("/app/github");
}

export async function reviewConflictAction(
  workspaceId: string,
  folderId: string,
  path: string,
) {
  const { userId } = await getWorkspaceContext();
  return reviewGithubConflict(userId, workspaceId, folderId, path);
}

export async function resolveConflictAction(
  workspaceId: string,
  folderId: string,
  path: string,
  revision: string,
  contentMd: string,
) {
  const { userId } = await getWorkspaceContext();
  const result = await reviewGithubConflict(
    userId,
    workspaceId,
    folderId,
    path,
    {
      revision,
      contentMd,
    },
  );
  if (!result.ok) return result;
  revalidatePath("/app/github");
  return { ok: true } as const;
}
