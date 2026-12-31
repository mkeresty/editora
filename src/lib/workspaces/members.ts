import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/db";
import { document, documentGuest, user, workspaceMember } from "@/db/schema";
import { isInviteRole, isUuid, type InviteRole } from "./access";

const owner = alias(workspaceMember, "owner");

export async function listMembersForOwner(userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) return null;
  const members = await db
    .select({
      id: workspaceMember.id,
      name: user.name,
      email: user.email,
      role: workspaceMember.role,
    })
    .from(workspaceMember)
    .innerJoin(
      owner,
      and(
        eq(owner.workspaceId, workspaceMember.workspaceId),
        eq(owner.userId, userId),
        eq(owner.role, "owner"),
      ),
    )
    .innerJoin(user, eq(workspaceMember.userId, user.id))
    .where(eq(workspaceMember.workspaceId, workspaceId))
    .orderBy(asc(workspaceMember.role), asc(workspaceMember.id));
  return members.length ? members : null;
}

export type MemberSummary = NonNullable<
  Awaited<ReturnType<typeof listMembersForOwner>>
>[number];

type Change = { kind: "remove" } | { kind: "role"; role: InviteRole };

/**
 * A membership ID identifies a single grant. A stale dialog must never modify
 * the same person's new grant after removal and a subsequent rejoin.
 */
export async function manageMemberForOwner(
  userId: string,
  workspaceId: string,
  membershipId: string,
  change: Change,
) {
  if (!isUuid(workspaceId) || !isUuid(membershipId)) return false;
  if (
    !change ||
    (change.kind !== "remove" && (change.kind !== "role" || !isInviteRole(change.role)))
  ) {
    return false;
  }

  return db.transaction(async (tx) => {
    const [actor] = await tx
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, userId),
          eq(workspaceMember.role, "owner"),
        ),
      )
      .for("share");
    if (!actor) return false;

    // UPDATE and DELETE take an exclusive row lock. PostgreSQL waits for
    // in-flight document writes holding a shared lock on this membership.
    const scope = and(
      eq(workspaceMember.workspaceId, workspaceId),
      eq(workspaceMember.id, membershipId),
      ne(workspaceMember.userId, userId),
      ne(workspaceMember.role, "owner"),
    );
    const mutation =
      change.kind === "remove"
        ? tx.delete(workspaceMember)
        : tx.update(workspaceMember).set({ role: change.role });
    const [changed] = await mutation.where(scope).returning();
    // Removing a member also ends any earlier guest access within this workspace.
    if (changed && change.kind === "remove") {
      await tx.delete(documentGuest).where(and(
        eq(documentGuest.userId, changed.userId),
        inArray(documentGuest.documentId, tx.select({ id: document.id }).from(document)
          .where(eq(document.workspaceId, workspaceId))),
      ));
    }
    return Boolean(changed);
  });
}
