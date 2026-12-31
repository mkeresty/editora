"use server";

import { getAuth } from "@/lib/auth/server";
import { getApplicationUserId } from "@/lib/auth/profile";
import {
  createThreadForUser,
  createSuggestionForOwner,
  decideSuggestionForUser,
  listMentionCandidatesForUser,
  listThreadsForUser,
  replyToThreadForUser,
  setThreadResolvedForUser,
} from "@/lib/comments/server";
import type { CommentAnchor, CommentResult, Thread } from "@/lib/comments/types";
import { CommentInputError, validateAnchor } from "@/lib/comments/validation";
import { getDocumentForUser } from "@/lib/documents/server";
import { copyeditHostFor } from "@/lib/suggestions/access";
import { startTask } from "@/lib/suggestions/presence";
import { requestCopyedit } from "@/lib/suggestions/provider";

async function withUser<T = unknown>(
  work: (userId: string) => Promise<CommentResult<T>>,
): Promise<CommentResult<T>> {
  try {
    const { data: session } = await getAuth().getSession();
    if (!session?.user) return { ok: false, error: "Sign in to access comments." };
    return await work(await getApplicationUserId(session.user));
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof CommentInputError
          ? error.message
          : "Could not access comments. Check your permissions and try again.",
    };
  }
}

export async function listMentionCandidatesAction(documentId: string) {
  return withUser<{ members: { id: string; name: string }[] }>(async (userId) => ({
    ok: true,
    members: await listMentionCandidatesForUser(userId, documentId),
  }));
}

export async function listThreadsAction(documentId: string) {
  return withUser<{ threads: Thread[] }>(async (userId) => {
    const threads = await listThreadsForUser(userId, documentId);
    return threads ? { ok: true, threads } : { ok: false, error: "Document unavailable." };
  });
}

export async function createThreadAction(
  documentId: string,
  anchor: CommentAnchor | null,
  body: string,
  mentionUserId?: string,
) {
  return withUser(async (userId) => {
    await createThreadForUser(userId, documentId, anchor, body, mentionUserId);
    return { ok: true };
  });
}

export async function replyToThreadAction(
  documentId: string,
  threadId: string,
  body: string,
  mentionUserId?: string,
) {
  return withUser(async (userId) => {
    await replyToThreadForUser(userId, documentId, threadId, body, mentionUserId);
    return { ok: true };
  });
}

export async function setThreadResolvedAction(
  documentId: string,
  threadId: string,
  resolved: boolean,
) {
  return withUser(async (userId) => {
    await setThreadResolvedForUser(userId, documentId, threadId, resolved);
    return { ok: true };
  });
}

export async function requestSuggestionAction(
  documentId: string,
  anchor: CommentAnchor,
  disclosedHost: string | null | undefined,
) {
  return withUser(async (userId) => {
    validateAnchor(anchor);
    const doc = await getDocumentForUser(userId, documentId);
    const host = copyeditHostFor(doc);
    if (!host || disclosedHost !== host) {
      return { ok: false, error: "Copyediting is unavailable. Refresh the document and try again." };
    }
    // No database lock spans the network request. The insert rechecks ownership.
    const finish = await startTask(documentId, userId, anchor);
    if (!finish) return { ok: false, error: "Copyeditor busy or unavailable. Reconnect and try again." };
    let replacement: string | null;
    try {
      replacement = await requestCopyedit(anchor.quote);
    } catch {
      await finish();
      return { ok: false, error: "No copyedit was returned. Your text is unchanged." };
    }
    if (!(await finish())) return { ok: false, error: "Copyedit cancelled or expired. Your text is unchanged." };
    if (replacement === null) return { ok: false, error: "No spelling or spacing changes found." };
    await createSuggestionForOwner(userId, documentId, anchor, replacement);
    return { ok: true };
  });
}

export async function decideSuggestionAction(
  documentId: string,
  threadId: string,
  decision: "approved" | "dismissed",
) {
  return withUser(async (userId) => {
    await decideSuggestionForUser(userId, documentId, threadId, decision);
    return { ok: true };
  });
}
