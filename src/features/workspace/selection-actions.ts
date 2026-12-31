"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  getWorkspaceContext,
  rememberWorkspace,
} from "@/lib/workspaces/context";
import {
  INVITE_COOKIE,
  pendingInviteCookie,
  readPendingInvite,
} from "@/lib/workspaces/pending-invite";
import { redeemWorkspaceInvite } from "@/lib/workspaces/server";

export async function switchWorkspaceAction(workspaceId: string) {
  const { workspaces } = await getWorkspaceContext();
  if (!workspaces.some((item) => item.id === workspaceId)) {
    return { error: "You no longer have access to that workspace." };
  }
  await rememberWorkspace(workspaceId);
  redirect("/app");
}

export async function joinWorkspaceAction(id: string) {
  const { userId } = await getWorkspaceContext();
  const store = await cookies();
  const pending = readPendingInvite(store.get(INVITE_COOKIE)?.value);
  // If another tab opened a different invite, require a fresh confirmation.
  if (!pending || pending.id !== id) redirect("/app/join");
  const result = await redeemWorkspaceInvite(userId, pending.token);
  store.set(pendingInviteCookie(null));
  if (!result.ok) redirect("/app/join");
  await rememberWorkspace(result.workspaceId);
  redirect("/app");
}

export async function cancelInviteAction(id: string) {
  const store = await cookies();
  if (readPendingInvite(store.get(INVITE_COOKIE)?.value)?.id === id) {
    store.set(pendingInviteCookie(null));
  }
  redirect("/app");
}
