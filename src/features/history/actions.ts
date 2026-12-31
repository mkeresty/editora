"use server";

import { getAuth } from "@/lib/auth/server";
import { getApplicationUserId } from "@/lib/auth/profile";
import {
  createCheckpointForUser,
  getVersionForUser,
  listVersionsForUser,
} from "@/lib/history/server";
import type {
  DocumentState,
  HistoryResult,
  VersionDetail,
  VersionPage,
} from "@/lib/history/types";

async function withUser<T>(
  action: (userId: string) => Promise<HistoryResult<T>>,
): Promise<HistoryResult<T>> {
  try {
    const { data: session } = await getAuth().getSession();
    if (!session?.user) return { ok: false, error: "Sign in to access version history." };
    return await action(await getApplicationUserId(session.user));
  } catch {
    return {
      ok: false,
      error: "Could not access version history. Check your permissions and try again.",
    };
  }
}

export async function listVersionsAction(documentId: string, before?: number) {
  return withUser<VersionPage>(async (userId) => {
    const page = await listVersionsForUser(userId, documentId, before);
    return page ? { ok: true, ...page } : { ok: false, error: "Document unavailable." };
  });
}

export async function getVersionAction(documentId: string, versionId: string) {
  return withUser<{ version: VersionDetail }>(async (userId) => {
    const version = await getVersionForUser(userId, documentId, versionId);
    return version ? { ok: true, version } : { ok: false, error: "Version unavailable." };
  });
}

export async function createCheckpointAction(documentId: string, expected?: DocumentState) {
  return withUser<{ versionNumber: number }>((userId) =>
    createCheckpointForUser(userId, documentId, expected),
  );
}
