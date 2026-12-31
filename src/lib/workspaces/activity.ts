import { sql } from "drizzle-orm";

import { decryptField } from "@/db/encryption";
import { db } from "@/db";
import {
  commentMessage,
  commentThread,
  document,
  documentVersion,
  user,
  workspaceMember,
} from "@/db/schema";
import { isUuid } from "./access";

const PAGE_SIZE = 10;

type Activity = {
  id: string;
  documentId: string;
  title: string;
  authorName: string;
  createdAt: string;
  versionNumber: number | null;
  threadId: string | null;
};

/** Preserve PostgreSQL microseconds to avoid dropping comments between pages. */
function parseCursor(value?: string) {
  if (typeof value !== "string" || value.length !== 64) return null;
  const [time, id] = value.split("~");
  if (
    !isUuid(id) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(time)
  )
    return null;
  const date = new Date(time);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() < 1 ||
    date.toISOString().slice(0, 23) !== time.slice(0, 23)
  )
    return null;
  return { time, id };
}

export async function getWorkspaceActivity(
  userId: string,
  workspaceId: string,
  before?: string,
) {
  const cursor = parseCursor(before);
  if (!isUuid(workspaceId) || (before !== undefined && !cursor)) {
    return { items: [], next: null };
  }

  // Both sources use the same membership snapshot. Only project metadata,
  // never the saved Markdown, quote or body of a discussion.
  const rows = await db.execute<Activity>(sql`
    WITH readable AS (
      SELECT d.id, d.title
      FROM ${document} d
      JOIN ${workspaceMember} m ON m.workspace_id = d.workspace_id
      WHERE m.user_id = ${userId} AND d.workspace_id = ${workspaceId}
    ), events AS (
      SELECT v.id, v.created_at, v.created_by, d.id AS document_id, d.title,
             v.version_number, NULL::uuid AS thread_id
      FROM readable d JOIN ${documentVersion} v ON v.document_id = d.id
      UNION ALL
      SELECT c.id, c.created_at, c.created_by, d.id, d.title, NULL, t.id
      FROM readable d
      JOIN ${commentThread} t ON t.document_id = d.id
      JOIN ${commentMessage} c ON c.thread_id = t.id
    )
    SELECT e.id, e.document_id AS "documentId", e.title, u.name AS "authorName",
           to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
           e.version_number AS "versionNumber", e.thread_id AS "threadId"
    FROM events e JOIN ${user} u ON u.id = e.created_by
    ${cursor ? sql`WHERE (e.created_at, e.id) < (${cursor.time}::timestamptz, ${cursor.id}::uuid)` : sql``}
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT ${PAGE_SIZE + 1}
  `);
  // Raw SQL does not run the column decoders.
  const items = rows.slice(0, PAGE_SIZE).map((row) => ({
    ...row,
    title: decryptField("document.title", row.title),
    authorName: decryptField("user.name", row.authorName),
  }));
  const last = items.at(-1);
  return {
    items,
    next:
      rows.length > PAGE_SIZE && last ? `${last.createdAt}~${last.id}` : null,
  };
}
