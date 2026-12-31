import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { document, folder, user, workspaceMember } from "@/db/schema";
import { recordDocumentVersion } from "@/lib/history/record";
import { canEdit, isUuid } from "@/lib/workspaces/access";

export type DocumentSummary = {
  id: string;
  title: string;
  folderId: string | null;
  updatedAt: Date;
};

export type FolderSummary = {
  id: string;
  name: string;
  connected?: boolean;
  syncing?: boolean;
};

/** Throws when the user is not a member of the document's workspace. */
async function requireMembership(userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) throw new Error("Invalid workspace");
  const [member] = await db
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(
      and(eq(workspaceMember.userId, userId), eq(workspaceMember.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!member) throw new Error("Not a member of this workspace");
}

export async function getPrimaryWorkspaceId(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: workspaceMember.workspaceId })
    .from(workspaceMember)
    .where(eq(workspaceMember.userId, userId))
    .orderBy(asc(workspaceMember.createdAt))
    .limit(1);
  return row?.workspaceId ?? null;
}

export async function listWorkspaceTree(userId: string, workspaceId: string) {
  await requireMembership(userId, workspaceId);

  const folders = (await db
    .select({ id: folder.id, name: folder.name, connected: sql<boolean>`${folder.githubDirectory} is not null`, syncing: sql<boolean>`${folder.githubSync} is not null` })
    .from(folder)
    .where(eq(folder.workspaceId, workspaceId))
    .orderBy(asc(folder.position), asc(folder.createdAt))) satisfies FolderSummary[];

  const documents: DocumentSummary[] = await db
    .select({
      id: document.id,
      title: document.title,
      folderId: document.folderId,
      updatedAt: document.updatedAt,
    })
    .from(document)
    .where(and(eq(document.workspaceId, workspaceId)))
    .orderBy(desc(document.updatedAt));

  return { folders, documents };
}

export async function listRecentDocuments(userId: string, limit = 5, workspaceId?: string) {
  if (workspaceId !== undefined && !isUuid(workspaceId)) return [];
  return db
    .select({
      id: document.id,
      title: document.title,
      updatedAt: document.updatedAt,
    })
    .from(document)
    .innerJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, document.workspaceId),
        eq(workspaceMember.userId, userId),
      ),
    )
    .where(workspaceId ? eq(document.workspaceId, workspaceId) : undefined)
    .orderBy(desc(document.updatedAt))
    .limit(limit);
}

type WriteTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type WriteTarget = { kind: "workspace" | "document" | "folder"; id: string };

/**
 * Resolve the workspace from the actual target, never from a client-supplied
 * permission or active workspace. Lock the membership until the write commits
 * so a concurrent role change cannot invalidate the authorization check.
 */
export async function withWriteAccess<T>(
  userId: string,
  target: WriteTarget,
  write: (tx: WriteTransaction, workspaceId: string) => Promise<T>,
) {
  if (!isUuid(target.id)) throw new Error("Invalid target");
  return db.transaction(async (tx) => {
    const scope =
      target.kind === "workspace"
        ? eq(workspaceMember.workspaceId, target.id)
        : inArray(
            workspaceMember.workspaceId,
            target.kind === "document"
              ? tx
                  .select({ id: document.workspaceId })
                  .from(document)
                  .where(eq(document.id, target.id))
              : tx
                  .select({ id: folder.workspaceId })
                  .from(folder)
                  .where(eq(folder.id, target.id)),
          );
    const [member] = await tx
      .select({ workspaceId: workspaceMember.workspaceId, role: workspaceMember.role })
      .from(workspaceMember)
      .where(and(eq(workspaceMember.userId, userId), scope))
      .for("share");
    if (!member || !canEdit(member.role)) throw new Error("Write access denied");
    return write(tx, member.workspaceId);
  });
}

async function requireFolder(
  tx: WriteTransaction,
  workspaceId: string,
  folderId: string | null,
) {
  if (folderId === null) return;
  if (!isUuid(folderId)) throw new Error("Invalid folder");
  const [target] = await tx
    .select({ id: folder.id })
    .from(folder)
    .where(and(eq(folder.id, folderId), eq(folder.workspaceId, workspaceId)))
    .for("key share");
  if (!target) throw new Error("Folder not found");
}

export async function createDocument(input: {
  userId: string;
  workspaceId: string;
  folderId?: string | null;
  title?: string;
  contentMd?: string;
}) {
  return withWriteAccess(
    input.userId,
    { kind: "workspace", id: input.workspaceId },
    async (tx, workspaceId) => {
      const folderId = input.folderId ?? null;
      await requireFolder(tx, workspaceId, folderId);
      const [created] = await tx
        .insert(document)
        .values({
          workspaceId,
          folderId,
          title: input.title?.trim() || "Untitled",
          contentMd: input.contentMd ?? "",
          createdBy: input.userId,
          updatedBy: input.userId,
        })
        .returning();
      // Capture the exact import before the editor can normalize Markdown.
      // A freshly inserted document is locked until this transaction commits.
      if (input.contentMd !== undefined) {
        await recordDocumentVersion(
          tx,
          {
            documentId: created.id,
            title: created.title,
            contentMd: created.contentMd,
            updatedBy: input.userId,
          },
          true,
        );
      }
      return created;
    },
  );
}

export async function createFolder(input: {
  userId: string;
  workspaceId: string;
  name: string;
}) {
  return withWriteAccess(
    input.userId,
    { kind: "workspace", id: input.workspaceId },
    async (tx, workspaceId) => {
      const name = input.name.trim() || "New folder";
      const [created] = await tx
        .insert(folder)
        .values({ workspaceId, name, createdBy: input.userId })
        .returning();
      return created;
    },
  );
}

export async function renameDocument(input: {
  userId: string;
  documentId: string;
  title: string;
}) {
  await saveDocumentContent({
    userId: input.userId,
    documentId: input.documentId,
    title: input.title,
  });
}

export async function deleteDocumentForUser(userId: string, documentId: string) {
  return withWriteAccess(
    userId,
    { kind: "document", id: documentId },
    async (tx, workspaceId) => {
      const [deleted] = await tx
        .delete(document)
        .where(and(eq(document.id, documentId), eq(document.workspaceId, workspaceId)))
        .returning({ id: document.id });
      if (!deleted) throw new Error("Document not found");
      return deleted;
    },
  );
}

export async function duplicateDocument(userId: string, documentId: string) {
  return withWriteAccess(
    userId,
    { kind: "document", id: documentId },
    async (tx, workspaceId) => {
      const [doc] = await tx
        .select({
          folderId: document.folderId,
          title: document.title,
          contentMd: document.contentMd,
        })
        .from(document)
        .where(and(eq(document.id, documentId), eq(document.workspaceId, workspaceId)));
      if (!doc) throw new Error("Document not found");
      await requireFolder(tx, workspaceId, doc.folderId);
      const [created] = await tx
        .insert(document)
        .values({
          workspaceId,
          folderId: doc.folderId,
          title: `${doc.title} copy`,
          contentMd: doc.contentMd,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();
      return created;
    },
  );
}

export async function moveDocumentToFolder(input: {
  userId: string;
  documentId: string;
  folderId: string | null;
}) {
  await withWriteAccess(
    input.userId,
    { kind: "document", id: input.documentId },
    async (tx, workspaceId) => {
      await requireFolder(tx, workspaceId, input.folderId);
      const [moved] = await tx
        .update(document)
        .set({ folderId: input.folderId, updatedBy: input.userId })
        .where(and(eq(document.id, input.documentId), eq(document.workspaceId, workspaceId)))
        .returning({ id: document.id });
      if (!moved) throw new Error("Document not found");
    },
  );
}

export async function renameFolderForUser(input: {
  userId: string;
  folderId: string;
  name: string;
}) {
  await withWriteAccess(
    input.userId,
    { kind: "folder", id: input.folderId },
    async (tx, workspaceId) => {
      const [renamed] = await tx
        .update(folder)
        .set({ name: input.name.trim() || "Untitled folder" })
        .where(and(eq(folder.id, input.folderId), eq(folder.workspaceId, workspaceId)))
        .returning({ id: folder.id });
      if (!renamed) throw new Error("Folder not found");
    },
  );
}

export async function deleteFolderForUser(userId: string, folderId: string) {
  // Documents inside fall back to the workspace root (folder_id set null).
  await withWriteAccess(userId, { kind: "folder", id: folderId }, async (tx, workspaceId) => {
    const [deleted] = await tx
      .delete(folder)
      .where(and(eq(folder.id, folderId), eq(folder.workspaceId, workspaceId), isNull(folder.githubDirectory)))
      .returning({ id: folder.id });
    if (!deleted) throw new Error("Folder not found");
  });
}

function membershipForDocument(userId: string) {
  return and(
    eq(workspaceMember.workspaceId, document.workspaceId),
    eq(workspaceMember.userId, userId),
  );
}

export async function getDocumentWorkspaceId(userId: string, documentId: string) {
  if (!isUuid(documentId)) return null;
  const [row] = await db
    .select({ workspaceId: document.workspaceId })
    .from(document)
    .innerJoin(workspaceMember, membershipForDocument(userId))
    .where(eq(document.id, documentId))
    .limit(1);
  return row?.workspaceId ?? null;
}

/** Ticket renewals need only the current role, even for very large documents. */
export async function getDocumentRole(userId: string, documentId: string) {
  if (!isUuid(documentId)) return null;
  const [row] = await db
    .select({ role: workspaceMember.role })
    .from(document)
    .innerJoin(workspaceMember, membershipForDocument(userId))
    .where(eq(document.id, documentId))
    .limit(1);
  return row?.role ?? null;
}

export async function getDocumentForUser(userId: string, documentId: string) {
  if (!isUuid(documentId)) return null;
  const [row] = await db
    .select({
      id: document.id,
      title: document.title,
      contentMd: document.contentMd,
      workspaceId: document.workspaceId,
      role: workspaceMember.role,
      folderId: document.folderId,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      folderName: folder.name,
      syncing: sql<boolean>`${folder.githubSync} is not null`,
      authorName: user.name,
    })
    .from(document)
    .leftJoin(
      folder,
      and(eq(document.folderId, folder.id), eq(document.workspaceId, folder.workspaceId)),
    )
    .innerJoin(user, eq(document.createdBy, user.id))
    .innerJoin(workspaceMember, membershipForDocument(userId))
    .where(eq(document.id, documentId))
    .limit(1);
  return row ?? null;
}

export async function saveDocumentContent(input: {
  userId: string;
  documentId: string;
  title?: string;
  expectedTitle?: string;
  contentMd?: string;
}) {
  if (input.contentMd !== undefined && process.env.NEXT_PUBLIC_COLLAB_HOST) {
    throw new Error("A live room owns document content");
  }
  if (input.title === undefined && input.contentMd === undefined) {
    throw new Error("Missing document changes");
  }
  const title = input.title === undefined ? undefined : input.title.trim() || "Untitled";
  return withWriteAccess(
    input.userId,
    { kind: "document", id: input.documentId },
    async (tx, workspaceId) => {
      const target = and(eq(document.id, input.documentId), eq(document.workspaceId, workspaceId));
      if (title !== undefined && input.expectedTitle !== undefined) {
        // Hold the row lock through the write. Compare the decoded title,
        // and accept a retry if an earlier successful response was lost.
        const [current] = await tx
          .select({ title: document.title })
          .from(document)
          .where(target)
          .for("update");
        if (!current) throw new Error("Document not found");
        if (current.title !== input.expectedTitle && current.title !== title) {
          return { ok: false as const, error: "Title changed", currentTitle: current.title };
        }
      }
      const [saved] = await tx
        .update(document)
        .set({
          ...(title !== undefined ? { title } : {}),
          // Solo writes invalidate any old room snapshot before collaboration resumes.
          ...(input.contentMd !== undefined
            ? { contentMd: input.contentMd, ydocState: null }
            : {}),
          updatedBy: input.userId,
          updatedAt: new Date(),
        })
        .where(target)
        .returning({
          documentId: document.id,
          title: document.title,
          contentMd: document.contentMd,
          updatedBy: document.updatedBy,
        });
      if (!saved) throw new Error("Document not found");
      await recordDocumentVersion(tx, saved);
      return { ok: true as const, savedTitle: saved.title };
    },
  );
}
