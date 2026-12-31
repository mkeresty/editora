"use server";
import { revalidatePath } from "next/cache";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { stopGithubSync } from "@/lib/github/sync";

export async function stopGithubSyncAction(
  workspaceId: string,
  folderId: string,
) {
  const { userId } = await getWorkspaceContext();
  await stopGithubSync(userId, workspaceId, folderId);
  revalidatePath("/app/github");
}
