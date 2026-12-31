import { desc, eq, sql } from "drizzle-orm";

import type { db } from "@/db";
import { documentVersion } from "@/db/schema";
import type { DocumentState } from "./types";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Snapshot = DocumentState & { documentId: string; updatedBy: string };

/**
 * Called inside an authorized transaction holding the document row lock
 * (FOR UPDATE or UPDATE). That lock serializes numbering across all writers.
 * Store the first real draft and at most one changed draft every five minutes.
 * A manual checkpoint bypasses the interval, never duplicate suppression.
 */
export async function recordDocumentVersion(
  tx: Transaction,
  snapshot: Snapshot,
  manual = false,
): Promise<number | null> {
  const { documentId, title, contentMd, updatedBy } = snapshot;
  const [last] = await tx
    .select({
      versionNumber: documentVersion.versionNumber,
      title: documentVersion.title,
      contentMd: documentVersion.contentMd,
      recent: sql<boolean>`${documentVersion.createdAt} > now() - interval '5 minutes'`,
    })
    .from(documentVersion)
    .where(eq(documentVersion.documentId, documentId))
    .orderBy(desc(documentVersion.versionNumber))
    .limit(1);

  if (last && last.title === title && last.contentMd === contentMd) return last.versionNumber;
  if (!manual && (last?.recent || !contentMd.trim())) return null;
  const versionNumber = (last?.versionNumber ?? 0) + 1;
  await tx.insert(documentVersion).values({
    documentId,
    versionNumber,
    title,
    contentMd,
    createdBy: updatedBy,
  });
  return versionNumber;
}
