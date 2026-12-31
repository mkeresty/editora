import { and, desc, eq, lt } from "drizzle-orm";

import { db } from "@/db";
import { document, documentVersion, user, workspaceMember } from "@/db/schema";
import { withWriteAccess } from "@/lib/documents/server";
import { isUuid } from "@/lib/workspaces/access";
import { recordDocumentVersion } from "./record";
import type { DocumentState, HistoryResult, VersionDetail, VersionPage } from "./types";

export { recordDocumentVersion };

const PAGE_SIZE = 30;

const summary = {
  id: documentVersion.id,
  versionNumber: documentVersion.versionNumber,
  title: documentVersion.title,
  createdAt: documentVersion.createdAt,
};

function memberOfDocument(userId: string) {
  return and(
    eq(workspaceMember.workspaceId, document.workspaceId),
    eq(workspaceMember.userId, userId),
  );
}

export async function listVersionsForUser(
  userId: string,
  documentId: string,
  before?: number,
): Promise<VersionPage | null> {
  if (!isUuid(documentId)) return null;
  if (
    before !== undefined &&
    (!Number.isSafeInteger(before) || before < 1 || before > 2147483647)
  ) {
    return null;
  }
  // A member with no history gets one null version. Non-members get no row.
  const rows = await db
    .select({ version: summary, authorName: user.name })
    .from(document)
    .innerJoin(workspaceMember, memberOfDocument(userId))
    .leftJoin(
      documentVersion,
      and(
        eq(documentVersion.documentId, document.id),
        before === undefined ? undefined : lt(documentVersion.versionNumber, before),
      ),
    )
    .leftJoin(user, eq(documentVersion.createdBy, user.id))
    .where(eq(document.id, documentId))
    .orderBy(desc(documentVersion.versionNumber))
    .limit(PAGE_SIZE + 1);
  if (!rows.length) return null;
  return {
    hasMore: rows.length > PAGE_SIZE,
    versions: rows
      .slice(0, PAGE_SIZE)
      .flatMap(({ version, authorName }) =>
        version ? [{ ...version, authorName: authorName ?? "Unknown author" }] : [],
      ),
  };
}

export async function getVersionForUser(
  userId: string,
  documentId: string,
  versionId: string,
): Promise<VersionDetail | null> {
  if (!isUuid(documentId) || !isUuid(versionId)) return null;
  const [version] = await db
    .select({ ...summary, contentMd: documentVersion.contentMd, authorName: user.name })
    .from(documentVersion)
    .innerJoin(document, eq(documentVersion.documentId, document.id))
    .innerJoin(workspaceMember, memberOfDocument(userId))
    .innerJoin(user, eq(documentVersion.createdBy, user.id))
    .where(and(eq(document.id, documentId), eq(documentVersion.id, versionId)))
    .limit(1);
  return version ?? null;
}

export async function createCheckpointForUser(
  userId: string,
  documentId: string,
  expected?: DocumentState,
): Promise<HistoryResult<{ versionNumber: number }>> {
  return withWriteAccess(
    userId,
    { kind: "document", id: documentId },
    async (tx, workspaceId) => {
      const [current] = await tx
        .select({ title: document.title, contentMd: document.contentMd })
        .from(document)
        .where(and(eq(document.id, documentId), eq(document.workspaceId, workspaceId)))
        .for("update");
      if (!current) return { ok: false, error: "Document unavailable." } as const;
      if (
        expected !== undefined &&
        (!expected ||
          expected.title !== current.title ||
          expected.contentMd !== current.contentMd)
      ) {
        return {
          ok: false,
          error:
            "The saved document differs from your draft. Wait for changes to sync and try again.",
        } as const;
      }
      const versionNumber = await recordDocumentVersion(
        tx,
        { ...current, documentId, updatedBy: userId },
        true,
      );
      if (versionNumber === null) throw new Error("Could not capture document version");
      return { ok: true, versionNumber } as const;
    },
  );
}
