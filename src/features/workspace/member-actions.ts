"use server";

import { getApplicationUserId } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";
import type { InviteRole } from "@/lib/workspaces/access";
import {
  listMembersForOwner,
  manageMemberForOwner,
  type MemberSummary,
} from "@/lib/workspaces/members";

type Failure = { ok: false; error: string };
type MutationResult = { ok: true } | Failure;

async function requireUserId() {
  const { data: session } = await getAuth().getSession();
  if (!session?.user) throw new Error("Not signed in");
  return getApplicationUserId(session.user);
}

export async function listMembersAction(
  workspaceId: string,
): Promise<{ ok: true; members: MemberSummary[] } | Failure> {
  try {
    const members = await listMembersForOwner(await requireUserId(), workspaceId);
    return members
      ? { ok: true, members }
      : { ok: false, error: "Only workspace owners can manage members." };
  } catch {
    return { ok: false, error: "Could not load workspace members. Try again." };
  }
}

export async function changeMemberRoleAction(
  workspaceId: string,
  membershipId: string,
  role: InviteRole,
): Promise<MutationResult> {
  try {
    const changed = await manageMemberForOwner(
      await requireUserId(),
      workspaceId,
      membershipId,
      {
        kind: "role",
        role,
      },
    );
    if (changed) return { ok: true };
    return { ok: false, error: "Access could not be changed. Refresh the member list." };
  } catch {
    return { ok: false, error: "Could not change access. Try again." };
  }
}

export async function removeMemberAction(
  workspaceId: string,
  membershipId: string,
): Promise<MutationResult> {
  try {
    const removed = await manageMemberForOwner(
      await requireUserId(),
      workspaceId,
      membershipId,
      { kind: "remove" },
    );
    if (removed) return { ok: true };
    return { ok: false, error: "This member could not be removed. Refresh the member list." };
  } catch {
    return { ok: false, error: "Could not remove this member. Try again." };
  }
}
