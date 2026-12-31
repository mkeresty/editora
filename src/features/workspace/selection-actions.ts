"use server";

import { redirect } from "next/navigation";

import {
  getWorkspaceContext,
  rememberWorkspace,
} from "@/lib/workspaces/context";
import { redeemWorkspaceInvite } from "@/lib/workspaces/server";

export async function switchWorkspaceAction(workspaceId: string) {
  const { workspaces } = await getWorkspaceContext();
  if (!workspaces.some((item) => item.id === workspaceId)) {
    return { error: "You no longer have access to that workspace." };
  }
  await rememberWorkspace(workspaceId);
  redirect("/app");
}

export async function joinWorkspaceAction(token: string) {
  const { userId } = await getWorkspaceContext();
  const result = await redeemWorkspaceInvite(userId, token);
  // A link may have been rotated after the preview was displayed.
  if (!result.ok) redirect("/app/join/invalid");
  await rememberWorkspace(result.workspaceId);
  redirect("/app");
}
