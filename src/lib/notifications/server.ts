import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { commentMessage, commentThread, document, user, workspaceMember } from "@/db/schema";
import { isUuid } from "@/lib/workspaces/access";
import type { MentionSummary } from "./types";

function membership(userId: string) {
  return and(
    eq(workspaceMember.workspaceId, document.workspaceId),
    eq(workspaceMember.userId, userId),
  );
}

export async function listMentionsForUser(
  userId: string,
  workspaceId: string,
): Promise<MentionSummary[]> {
  if (!isUuid(workspaceId)) return [];
  return db
    .select({
      id: commentMessage.id,
      threadId: commentMessage.threadId,
      documentId: document.id,
      title: document.title,
      authorName: user.name,
      body: commentMessage.body,
      createdAt: commentMessage.createdAt,
      read: isNotNull(commentMessage.mentionReadAt).mapWith(Boolean),
    })
    .from(commentMessage)
    .innerJoin(commentThread, eq(commentMessage.threadId, commentThread.id))
    .innerJoin(document, eq(commentThread.documentId, document.id))
    .innerJoin(workspaceMember, membership(userId))
    .innerJoin(user, eq(commentMessage.createdBy, user.id))
    .where(
      and(eq(commentMessage.mentionedUserId, userId), eq(document.workspaceId, workspaceId)),
    )
    .orderBy(desc(commentMessage.createdAt), desc(commentMessage.id))
    .limit(50);
}

/** Restrict the UPDATE itself to this recipient's current workspaces. */
export async function markMentionReadForUser(userId: string, id: string) {
  if (!isUuid(id)) return false;
  const accessibleThreads = db
    .select({ id: commentThread.id })
    .from(commentThread)
    .innerJoin(document, eq(commentThread.documentId, document.id))
    .innerJoin(workspaceMember, membership(userId));
  const [marked] = await db
    .update(commentMessage)
    .set({ mentionReadAt: sql`coalesce(${commentMessage.mentionReadAt}, now())` })
    .where(
      and(
        eq(commentMessage.id, id),
        eq(commentMessage.mentionedUserId, userId),
        inArray(commentMessage.threadId, accessibleThreads),
      ),
    )
    .returning({ id: commentMessage.id });
  return Boolean(marked);
}
