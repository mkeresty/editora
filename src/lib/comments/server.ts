import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { commentMessage, commentThread, document, user, workspaceMember } from "@/db/schema";
import { withWriteAccess } from "@/lib/documents/server";
import { isUuid } from "@/lib/workspaces/access";
import type { CommentAnchor, Thread } from "./types";
import { CommentInputError, messageBody, validateAnchor } from "./validation";

export async function listThreadsForUser(
  userId: string,
  documentId: string,
): Promise<Thread[] | null> {
  if (!isUuid(documentId)) return null;
  const rows = await db
    .select({
      thread: {
        id: commentThread.id,
        quote: commentThread.quote,
        start: commentThread.start,
        end: commentThread.end,
        resolved: commentThread.resolved,
      },
      message: {
        id: commentMessage.id,
        body: commentMessage.body,
        createdAt: commentMessage.createdAt,
      },
      authorName: user.name,
    })
    .from(document)
    .innerJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, document.workspaceId),
        eq(workspaceMember.userId, userId),
      ),
    )
    .leftJoin(commentThread, eq(commentThread.documentId, document.id))
    .leftJoin(commentMessage, eq(commentMessage.threadId, commentThread.id))
    .leftJoin(user, eq(commentMessage.createdBy, user.id))
    .where(eq(document.id, documentId))
    .orderBy(
      asc(commentThread.createdAt),
      asc(commentThread.id),
      asc(commentMessage.createdAt),
      asc(commentMessage.id),
    );
  // An authorized read of a document without threads yields a single null join.
  if (!rows.length) return null;
  const threads = new Map<string, Thread>();
  for (const { thread, message, authorName } of rows) {
    if (!thread || !message) continue;
    const { id, resolved, quote, start, end } = thread;
    let item = threads.get(id);
    if (!item) {
      item = { id, resolved, anchor: { quote, start, end }, messages: [] };
      threads.set(id, item);
    }
    item.messages.push({ ...message, authorName: authorName ?? "Unknown author" });
  }
  return [...threads.values()];
}

export async function createThreadForUser(
  userId: string,
  documentId: string,
  anchor: CommentAnchor,
  body: string,
) {
  validateAnchor(anchor);
  const text = messageBody(body);
  await withWriteAccess(userId, { kind: "document", id: documentId }, async (tx) => {
    // Only take anchor fields from the browser. The session determines the author.
    const [created] = await tx
      .insert(commentThread)
      .values({
        documentId,
        quote: anchor.quote,
        start: anchor.start,
        end: anchor.end,
        createdBy: userId,
      })
      .returning({ id: commentThread.id });
    await tx
      .insert(commentMessage)
      .values({ threadId: created.id, body: text, createdBy: userId });
  });
}

function threadScope(documentId: string, threadId: string) {
  if (!isUuid(threadId)) throw new CommentInputError("Thread unavailable.");
  return and(eq(commentThread.documentId, documentId), eq(commentThread.id, threadId));
}

export async function replyToThreadForUser(
  userId: string,
  documentId: string,
  threadId: string,
  body: string,
) {
  const text = messageBody(body);
  await withWriteAccess(userId, { kind: "document", id: documentId }, async (tx) => {
    // Serialize replies with resolution, so a closed thread cannot gain a reply.
    const [thread] = await tx
      .select({ resolved: commentThread.resolved })
      .from(commentThread)
      .where(threadScope(documentId, threadId))
      .for("update");
    if (!thread) throw new CommentInputError("Thread unavailable.");
    if (thread.resolved) throw new CommentInputError("Reopen this thread before replying.");
    await tx.insert(commentMessage).values({ threadId, body: text, createdBy: userId });
  });
}

export async function setThreadResolvedForUser(
  userId: string,
  documentId: string,
  threadId: string,
  resolved: boolean,
) {
  if (typeof resolved !== "boolean") throw new CommentInputError("Invalid resolution.");
  await withWriteAccess(userId, { kind: "document", id: documentId }, async (tx) => {
    const [thread] = await tx
      .update(commentThread)
      .set({ resolved })
      .where(threadScope(documentId, threadId))
      .returning({ id: commentThread.id });
    if (!thread) throw new CommentInputError("Thread unavailable.");
  });
}
