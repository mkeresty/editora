import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/db";
import { commentMessage, commentThread, document, user, workspaceMember } from "@/db/schema";
import { withWriteAccess } from "@/lib/documents/server";
import { isUuid } from "@/lib/workspaces/access";
import {
  MAX_SUGGESTION_LENGTH,
  type CommentAnchor,
  type SuggestionDecision,
  type Thread,
} from "./types";
import { CommentInputError, messageBody, validateAnchor } from "./validation";

const mentionedUser = alias(user, "mentioned_user");
const candidate = alias(workspaceMember, "candidate");

export async function listMentionCandidatesForUser(userId: string, documentId: string) {
  if (!isUuid(documentId)) return [];
  const candidates = await db
    .select({ id: user.id, name: user.name })
    .from(document)
    .innerJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, document.workspaceId),
        eq(workspaceMember.userId, userId),
        inArray(workspaceMember.role, ["owner", "member"]),
      ),
    )
    .innerJoin(candidate, eq(candidate.workspaceId, document.workspaceId))
    .innerJoin(user, eq(user.id, candidate.userId))
    .where(and(eq(document.id, documentId), ne(candidate.userId, userId)))
    .orderBy(asc(user.id));
  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

async function checkRecipient(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  workspaceId: string,
  userId: string,
  recipient: string | undefined,
) {
  if (recipient === undefined) return;
  if (
    typeof recipient !== "string" ||
    !recipient ||
    recipient.length > 255 ||
    recipient.includes("\0") ||
    recipient === userId
  ) {
    throw new CommentInputError("Select another workspace member.");
  }
  const [member] = await tx
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(
      and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, recipient)),
    )
    .for("share");
  if (!member) throw new CommentInputError("Select another workspace member.");
}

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
        suggestion: commentThread.suggestion,
        decision: commentThread.decision,
      },
      message: {
        id: commentMessage.id,
        body: commentMessage.body,
        createdAt: commentMessage.createdAt,
      },
      authorName: user.name,
      mentionedName: mentionedUser.name,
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
    .leftJoin(mentionedUser, eq(commentMessage.mentionedUserId, mentionedUser.id))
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
  for (const { thread, message, authorName, mentionedName } of rows) {
    if (!thread || !message) continue;
    const { id, resolved, quote, start, end } = thread;
    let item = threads.get(id);
    if (!item) {
      // Empty quotes are forbidden for passage anchors. Reserve an encrypted
      // empty string and two null positions for a whole-document discussion.
      const anchor = quote === "" && start === null && end === null
        ? null
        : { quote, start, end };
      item = { id, resolved, anchor, messages: [] };
      if (thread.suggestion !== null) {
        item.suggestion = { replacement: thread.suggestion, decision: thread.decision };
      }
      threads.set(id, item);
    }
    item.messages.push({
      ...message,
      mentionedName,
      authorName: authorName ?? "Unknown author",
    });
  }
  return [...threads.values()];
}

export async function createThreadForUser(
  userId: string,
  documentId: string,
  anchor: CommentAnchor | null,
  body: string,
  mentionUserId?: string,
) {
  await createDiscussion(userId, documentId, anchor, {
    kind: "comment",
    body: messageBody(body),
    mentionUserId,
  });
}

export async function createSuggestionForOwner(
  userId: string,
  documentId: string,
  anchor: CommentAnchor,
  replacement: string,
): Promise<void> {
  if (
    typeof replacement !== "string" ||
    !replacement.trim() ||
    replacement.length > MAX_SUGGESTION_LENGTH ||
    replacement.includes("\0") ||
    replacement.includes("\v") ||
    replacement.includes("\f") ||
    /[\r\n\u0085\u2028\u2029]/u.test(replacement)
  ) {
    throw new CommentInputError("The suggestion must be a single line of up to 2,000 characters.");
  }
  await createDiscussion(userId, documentId, anchor, { kind: "suggestion", replacement });
}

async function createDiscussion(
  userId: string,
  documentId: string,
  anchor: CommentAnchor | null,
  entry:
    | { kind: "comment"; body: string; mentionUserId?: string }
    | { kind: "suggestion"; replacement: string },
) {
  if (anchor !== null) {
    validateAnchor(anchor);
  } else if (entry.kind === "suggestion") {
    throw new CommentInputError("Select a passage to request a copyedit.");
  }
  await withWriteAccess(
    userId,
    { kind: "document", id: documentId },
    async (tx, workspaceId) => {
      if (entry.kind === "suggestion") {
        // withWriteAccess holds a share lock on this membership until commit.
        // Recheck ownership here in case it changed during the provider call.
        const [owner] = await tx
          .select({ id: workspaceMember.id })
          .from(workspaceMember)
          .where(
            and(
              eq(workspaceMember.workspaceId, workspaceId),
              eq(workspaceMember.userId, userId),
              eq(workspaceMember.role, "owner"),
            ),
          );
        if (!owner) throw new CommentInputError("Only the workspace owner can request suggestions.");
      } else {
        await checkRecipient(tx, workspaceId, userId, entry.mentionUserId);
      }
      // Ordinary comments cannot supply a suggestion or decision via the anchor.
      const [created] = await tx
        .insert(commentThread)
        .values({
          documentId,
          quote: anchor?.quote ?? "",
          start: anchor?.start ?? null,
          end: anchor?.end ?? null,
          suggestion: entry.kind === "suggestion" ? entry.replacement : null,
          createdBy: userId,
        })
        .returning({ id: commentThread.id });
      await tx.insert(commentMessage).values({
        threadId: created.id,
        body: entry.kind === "suggestion"
          ? "Requested a copyedit for this passage."
          : entry.body,
        createdBy: userId,
        mentionedUserId: entry.kind === "comment" ? entry.mentionUserId : undefined,
      });
    },
  );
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
  mentionUserId?: string,
) {
  const text = messageBody(body);
  await withWriteAccess(
    userId,
    { kind: "document", id: documentId },
    async (tx, workspaceId) => {
      await checkRecipient(tx, workspaceId, userId, mentionUserId);
      // Serialize replies with resolution, so a closed thread cannot gain a reply.
      const [thread] = await tx
        .select({ resolved: commentThread.resolved, decision: commentThread.decision })
        .from(commentThread)
        .where(threadScope(documentId, threadId))
        .for("update");
      if (!thread) throw new CommentInputError("Thread unavailable.");
      if (thread.decision) throw new CommentInputError("This suggestion has already been reviewed.");
      if (thread.resolved) throw new CommentInputError("Reopen this thread before replying.");
      await tx
        .insert(commentMessage)
        .values({ threadId, body: text, createdBy: userId, mentionedUserId: mentionUserId });
    },
  );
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
      .where(and(threadScope(documentId, threadId), isNull(commentThread.suggestion)))
      .returning({ id: commentThread.id });
    if (!thread) throw new CommentInputError("Thread unavailable.");
  });
}

export async function decideSuggestionForUser(
  userId: string,
  documentId: string,
  threadId: string,
  decision: SuggestionDecision,
): Promise<void> {
  if (decision !== "approved" && decision !== "dismissed") {
    throw new CommentInputError("Choose whether to approve or dismiss this suggestion.");
  }
  await withWriteAccess(userId, { kind: "document", id: documentId }, async (tx) => {
    // Concurrent reviewers compete for the same pending row. Only the winner
    // records a message. Applying approved text belongs to the live editor.
    const [reviewed] = await tx
      .update(commentThread)
      .set({ decision, resolved: true })
      .where(
        and(
          threadScope(documentId, threadId),
          isNotNull(commentThread.suggestion),
          isNull(commentThread.decision),
          eq(commentThread.resolved, false),
        ),
      )
      .returning({ id: commentThread.id });
    if (!reviewed) {
      throw new CommentInputError("This suggestion is unavailable or has already been reviewed.");
    }
    await tx.insert(commentMessage).values({
      threadId: reviewed.id,
      body: decision === "approved" ? "Approved the suggestion." : "Dismissed the suggestion.",
      createdBy: userId,
    });
  });
}
