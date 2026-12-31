import { and, desc, eq, gt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { document, workspaceMember } from "@/db/schema";

/**
 * A literal, case-insensitive substring search. Keep the membership check in
 * the query, and extract just the matching context inside PostgreSQL so whole
 * documents never need to travel to the command palette.
 */
export async function searchDocuments(
  userId: string,
  workspaceId: string,
  query: string,
) {
  const titleAt = sql<number>`strpos(lower(${document.title}), lower(${query}))`;
  const bodyAt = sql<number>`strpos(lower(${document.contentMd}), lower(${query}))`;
  return db
    .select({
      id: document.id,
      title: document.title,
      excerpt: sql<string | null>`case when ${bodyAt} > 0 then
        substring(${document.contentMd} from greatest(1, ${bodyAt} - 36) for 196)
      end`,
    })
    .from(document)
    .innerJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, document.workspaceId),
        eq(workspaceMember.userId, userId),
      ),
    )
    .where(
      and(
        eq(document.workspaceId, workspaceId),
        or(gt(titleAt, 0), gt(bodyAt, 0)),
      ),
    )
    .orderBy(desc(gt(titleAt, 0)), desc(document.updatedAt), document.id)
    .limit(20);
}
