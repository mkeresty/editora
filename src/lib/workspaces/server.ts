import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import { lookupDigest } from "@/db/encryption";
import { db } from "@/db";
import type * as schema from "@/db/schema";
import { workspace, workspaceInvite, workspaceMember } from "@/db/schema";
import { slugify } from "@/lib/utils/slugify";
import { isInviteRole, isUuid, type InviteRole } from "@/lib/workspaces/access";

type Database = PostgresJsDatabase<typeof schema>;

/**
 * Provisions the default workspace for a brand-new profile. The first load of
 * /app can render the layout more than once concurrently, so this is
 * serialized per user with a transaction-scoped advisory lock: the second
 * caller waits, finds the first caller's workspace, and returns it instead of
 * racing it to a duplicate slug.
 */
export async function createDefaultWorkspace(
  database: Database,
  userId: string,
  userName: string,
) {
  return database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

    const [existingMembership] = await tx
      .select({ workspaceId: workspace.id, name: workspace.name, slug: workspace.slug })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
      .where(eq(workspaceMember.userId, userId))
      .orderBy(asc(workspace.createdAt))
      .limit(1);
    if (existingMembership) return existingMembership;

    const baseName = `${userName.split(" ")[0] || "My"}'s Workspace`;

    for (let attempt = 0; attempt < 5; attempt++) {
      const base = slugify(baseName);
      const slug = attempt === 0 ? base : `${base}-${crypto.randomUUID().slice(0, 6)}`;

      const [created] = await tx
        .insert(workspace)
        .values({ name: baseName, slug, createdBy: userId })
        .onConflictDoNothing()
        .returning();

      if (created) {
        await tx
          .insert(workspaceMember)
          .values({ workspaceId: created.id, userId, role: "owner" });
        return created;
      }
      // Slug taken by someone else's workspace — try a fresh suffix.
    }

    throw new Error("Could not provision a default workspace");
  });
}

export async function getUserWorkspaces(userId: string) {
  return db
    .select({
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      role: workspaceMember.role,
    })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId))
    .orderBy(asc(workspace.createdAt));
}

/* --------------------------------------------------------------------- */
/* Invites                                                               */
/* --------------------------------------------------------------------- */

/** 128 bits of entropy, URL-safe — the only secret gating workspace access. */
function generateInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Serialize per workspace, including the first request when no invite exists.
 * A no-key lock permits the FK check when another user joins concurrently.
 */
async function manageInvite(
  userId: string,
  workspaceId: string,
  role: InviteRole,
  rotate: boolean,
) {
  if (!isUuid(workspaceId) || !isInviteRole(role)) return null;
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .innerJoin(workspaceMember, eq(workspaceMember.workspaceId, workspace.id))
      .where(
        and(
          eq(workspace.id, workspaceId),
          eq(workspaceMember.userId, userId),
          eq(workspaceMember.role, "owner"),
        ),
      )
      .for("no key update");
    if (!owner) return null;

    const scope = and(
      eq(workspaceInvite.workspaceId, workspaceId),
      eq(workspaceInvite.role, role),
    );
    if (rotate) {
      // Include any duplicate tokens issued concurrently by older versions.
      await tx.delete(workspaceInvite).where(scope);
    } else {
      const [existing] = await tx
        .select({ token: workspaceInvite.token })
        .from(workspaceInvite)
        .where(scope)
        .orderBy(desc(workspaceInvite.createdAt), desc(workspaceInvite.id))
        .limit(1);
      if (existing) return existing;
    }

    const [created] = await tx
      .insert(workspaceInvite)
      .values({ workspaceId, role, token: generateInviteToken(), createdBy: userId })
      .returning({ token: workspaceInvite.token });
    return created;
  });
}

export async function getOrCreateWorkspaceInvite(
  userId: string,
  workspaceId: string,
  role: InviteRole = "member",
) {
  return manageInvite(userId, workspaceId, role, false);
}

export async function regenerateWorkspaceInvite(
  userId: string,
  workspaceId: string,
  role: InviteRole = "member",
) {
  return manageInvite(userId, workspaceId, role, true);
}

async function readInvite(database: Database, token: string, lock: boolean) {
  if (typeof token !== "string" || !/^[a-zA-Z0-9_-]{22}$/.test(token)) return null;
  const query = database
    .select({
      workspaceId: workspaceInvite.workspaceId,
      workspaceName: workspace.name,
      token: workspaceInvite.token,
      role: workspaceInvite.role,
    })
    .from(workspaceInvite)
    .innerJoin(workspace, eq(workspace.id, workspaceInvite.workspaceId))
    .where(eq(workspaceInvite.tokenLookup, lookupDigest("workspace_invite.token", token)))
    .limit(1);
  // A rotate either completes before this read or waits until the join commits.
  const [row] = await (lock ? query.for("share", { of: workspaceInvite }) : query);
  if (!row || row.token !== token || !isInviteRole(row.role)) return null;
  return { workspaceId: row.workspaceId, workspaceName: row.workspaceName, role: row.role };
}

export async function getInvitePreview(token: string) {
  return readInvite(db, token, false);
}

export type RedeemInviteResult =
  | { ok: true; workspaceId: string; workspaceName: string; alreadyMember: boolean }
  | { ok: false; error: "not_found" };

export async function redeemWorkspaceInvite(
  userId: string,
  token: string,
): Promise<RedeemInviteResult> {
  return db.transaction(async (tx) => {
    const invite = await readInvite(tx, token, true);
    if (!invite) return { ok: false, error: "not_found" };

    // Never change a role through a link, even under concurrent redemptions.
    const [joined] = await tx
      .insert(workspaceMember)
      .values({ workspaceId: invite.workspaceId, userId, role: invite.role })
      .onConflictDoNothing({ target: [workspaceMember.workspaceId, workspaceMember.userId] })
      .returning({ id: workspaceMember.id });
    return {
      ok: true,
      workspaceId: invite.workspaceId,
      workspaceName: invite.workspaceName,
      alreadyMember: !joined,
    };
  });
}
