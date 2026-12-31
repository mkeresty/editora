"use server";

import { getAuth } from "@/lib/auth/server";
import { getApplicationUserId } from "@/lib/auth/profile";
import {
  createThreadForUser,
  listThreadsForUser,
  replyToThreadForUser,
  setThreadResolvedForUser,
} from "@/lib/comments/server";
import type { CommentAnchor, CommentResult, Thread } from "@/lib/comments/types";
import { CommentInputError } from "@/lib/comments/validation";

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

export async function listThreadsAction(documentId: string) {
  return withUser<{ threads: Thread[] }>(async (userId) => {
    const threads = await listThreadsForUser(userId, documentId);
    return threads ? { ok: true, threads } : { ok: false, error: "Document unavailable." };
  });
}

export async function createThreadAction(
  documentId: string,
  anchor: CommentAnchor,
  body: string,
) {
  return withUser(async (userId) => {
    await createThreadForUser(userId, documentId, anchor, body);
    return { ok: true };
  });
}

export async function replyToThreadAction(documentId: string, threadId: string, body: string) {
  return withUser(async (userId) => {
    await replyToThreadForUser(userId, documentId, threadId, body);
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
