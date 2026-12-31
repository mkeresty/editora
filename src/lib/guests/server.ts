import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, or, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  document,
  documentGuest as guest,
  user,
  workspaceMember,
} from "@/db/schema";
import { isUuid } from "@/lib/workspaces/access";
import { invitationToken } from "@/lib/workspaces/pending-invite";

const active = gt(guest.createdAt, sql`now() - interval '24 hours'`);
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
type Operation =
  { kind: "list" } | { kind: "invite" } | { kind: "remove"; id: string };

export async function manageGuests(
  userId: string,
  documentId: string,
  operation: Operation,
) {
  if (!isUuid(documentId)) return null;
  return db.transaction(async (tx) => {
    // Serialize invitations with revocations and lock the owner's actual role.
    const [owner] = await tx
      .select({ id: document.id })
      .from(document)
      .innerJoin(
        workspaceMember,
        eq(workspaceMember.workspaceId, document.workspaceId),
      )
      .where(
        and(
          eq(document.id, documentId),
          eq(workspaceMember.userId, userId),
          eq(workspaceMember.role, "owner"),
        ),
      )
      .for("update");
    if (!owner) return null;

    const scope = eq(guest.documentId, documentId);
    let invite: { id: string; token: string } | null = null;
    if (operation.kind === "invite") {
      await tx.delete(guest).where(and(scope, isNull(guest.userId)));
      const token = randomBytes(16).toString("base64url");
      const [created] = await tx
        .insert(guest)
        .values({ documentId, tokenDigest: digest(token) })
        .returning({ id: guest.id });
      invite = { id: created.id, token };
    } else if (operation.kind === "remove" && isUuid(operation.id)) {
      await tx.delete(guest).where(and(scope, eq(guest.id, operation.id)));
    } else if (operation.kind !== "list") return null;

    const grants = await tx
      .select({ id: guest.id, name: user.name, email: user.email })
      .from(guest)
      .leftJoin(user, eq(guest.userId, user.id))
      .where(and(scope, or(isNotNull(guest.userId), active)))
      .orderBy(desc(guest.createdAt));
    return { invite, grants };
  });
}

export async function acceptGuest(userId: string, token: string) {
  if (!invitationToken(token)) return null;
  return db.transaction(async (tx) => {
    const [pending] = await tx
      .select({
        id: guest.id,
        documentId: guest.documentId,
        workspaceId: document.workspaceId,
      })
      .from(guest)
      .innerJoin(document, eq(document.id, guest.documentId))
      .where(and(eq(guest.tokenDigest, digest(token)), active))
      .for("update", { of: guest });
    if (!pending) return null;
    const [member] = await tx
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.userId, userId),
          eq(workspaceMember.workspaceId, pending.workspaceId),
        ),
      );
    if (member) return null;
    const [existing] = await tx
      .select({ id: guest.id })
      .from(guest)
      .where(
        and(eq(guest.userId, userId), eq(guest.documentId, pending.documentId)),
      );
    if (existing) {
      await tx.delete(guest).where(eq(guest.id, pending.id));
      return existing.id;
    }
    await tx
      .update(guest)
      .set({ userId, tokenDigest: null })
      .where(eq(guest.id, pending.id));
    return pending.id;
  });
}

// Deliberately separate from workspace roles, room tickets, history and discussions.
// Only the current durable title and body are ever returned by this endpoint.
export async function readGuest(userId: string, grantId: string) {
  if (!isUuid(grantId)) return null;
  const [value] = await db
    .select({ title: document.title, contentMd: document.contentMd })
    .from(guest)
    .innerJoin(document, eq(document.id, guest.documentId))
    .where(and(eq(guest.id, grantId), eq(guest.userId, userId)));
  return value ?? null;
}
