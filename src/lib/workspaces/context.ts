import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { db } from "@/db";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { githubConfigured } from "@/lib/github/auth";
import { getAuth } from "@/lib/auth/server";
import {
  getDocumentWorkspaceId,
  listWorkspaceTree,
} from "@/lib/documents/server";
import { selectWorkspace } from "./selection";
import { createDefaultWorkspace, getUserWorkspaces } from "./server";

const WORKSPACE_COOKIE = "active_workspace";

/** Shared by the layout, page and navigation for this request only. */
export const getWorkspaceContext = cache(async () => {
  const { data: session } = await getAuth().getSession();
  if (!session?.user) redirect("/sign-in");

  const profile = await resolveApplicationProfile(session.user);
  if (!profile.ok) redirect("/verify-email");
  const { userId } = profile;
  let workspaces = await getUserWorkspaces(userId);
  if (workspaces.length === 0) {
    await createDefaultWorkspace(db, userId, session.user.name);
    workspaces = await getUserWorkspaces(userId);
  }
  return {
    userId,
    user: {
      name: session.user.name,
      email: session.user.email,
      emailVerified: session.user.emailVerified,
      image: session.user.image ?? null,
    },
    workspaces,
  };
});

export async function getWorkspaceShell(documentId?: string, requestedWorkspaceId?: string) {
  const { user, userId, workspaces } = await getWorkspaceContext();
  const preferred = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const documentWorkspaceId =
    documentId === undefined
      ? undefined
      : await getDocumentWorkspaceId(userId, documentId);
  if (documentWorkspaceId === null) notFound();

  const activeWorkspace = selectWorkspace(
    workspaces,
    preferred,
    documentWorkspaceId ?? requestedWorkspaceId,
  );
  if (!activeWorkspace) notFound();
  const tree = await listWorkspaceTree(userId, activeWorkspace.id);
  return {
    user,
    workspaces,
    activeWorkspace,
    ...tree,
    githubEnabled: activeWorkspace.role === "owner" && githubConfigured(activeWorkspace.id),
  };
}

/** Only called by actions after confirming membership or redeeming an invite. */
export async function rememberWorkspace(workspaceId: string) {
  (await cookies()).set(WORKSPACE_COOKIE, workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/app",
    maxAge: 60 * 60 * 24 * 90,
  });
}
