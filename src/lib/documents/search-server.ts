import { and, desc, eq, gt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { document, workspaceMember } from "@/db/schema";
import { isUuid } from "@/lib/workspaces/access";
import { searchTerm, type DocumentMatch } from "./search";

const RESULT_LIMIT = 20;
const BATCH_SIZE = 16;

/**
 * Encrypted fields can only be searched after Drizzle decodes them. Scope
 * every batch to current membership and keep at most one batch of documents
 * plus the best title/body excerpts. No query or plaintext index lives in SQL.
 */
export async function searchDocuments(
  userId: string,
  workspaceId: string,
  query: string,
  signal?: AbortSignal,
): Promise<DocumentMatch[]> {
  const term = searchTerm(query);
  if (!term || !isUuid(workspaceId)) return [];
  // Escape every regex metacharacter. Unicode matching keeps offsets relative
  // to the original Markdown even for characters that expand in lowercase.
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  const titles: DocumentMatch[] = [];
  const bodies: DocumentMatch[] = [];
  let cursor: { time: string; id: string } | undefined;
  while (!signal?.aborted) {
    const rows = await db
      .select({
        id: document.id,
        title: document.title,
        contentMd: document.contentMd,
        // A JS Date would lose microseconds and could skip adjacent rows.
        time: sql<string>`${document.updatedAt}::text`,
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
          cursor &&
            or(
              sql`${document.updatedAt} < ${cursor.time}::timestamptz`,
              and(
                sql`${document.updatedAt} = ${cursor.time}::timestamptz`,
                gt(document.id, cursor.id),
              ),
            ),
        ),
      )
      .orderBy(desc(document.updatedAt), document.id)
      .limit(BATCH_SIZE);

    for (const { id, title, contentMd } of rows) {
      const inTitle = literal.test(title);
      if (!inTitle && titles.length + bodies.length >= RESULT_LIMIT) continue;
      const at = contentMd.search(literal);
      if (!inTitle && at < 0) continue;
      const start = Math.max(0, at - 36);
      const excerpt = at < 0 ? null : contentMd.slice(start, start + 196);
      (inTitle ? titles : bodies).push({ id, title, excerpt });
      if (titles.length === RESULT_LIMIT) return titles;
    }
    if (rows.length < BATCH_SIZE) break;
    const { time, id } = rows[rows.length - 1];
    cursor = { time, id };
  }
  return signal?.aborted ? [] : [...titles, ...bodies].slice(0, RESULT_LIMIT);
}
