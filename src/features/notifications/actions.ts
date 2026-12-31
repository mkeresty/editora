"use server";

import { getAuth } from "@/lib/auth/server";
import { getApplicationUserId } from "@/lib/auth/profile";
import { listMentionsForUser, markMentionReadForUser } from "@/lib/notifications/server";
import type { MentionSummary } from "@/lib/notifications/types";

type Failure = { ok: false; error: string };

async function requireUserId() {
  const { data: session } = await getAuth().getSession();
  if (!session?.user) throw new Error("Not signed in");
  return getApplicationUserId(session.user);
}

export async function listMentionsAction(
  workspaceId: string,
): Promise<{ ok: true; mentions: MentionSummary[] } | Failure> {
  try {
    return {
      ok: true,
      mentions: await listMentionsForUser(await requireUserId(), workspaceId),
    };
  } catch {
    return { ok: false, error: "Could not load mentions. Try again." };
  }
}

export async function markMentionReadAction(id: string): Promise<{ ok: true } | Failure> {
  try {
    const marked = await markMentionReadForUser(await requireUserId(), id);
    return marked ? { ok: true } : { ok: false, error: "Mention unavailable." };
  } catch {
    return { ok: false, error: "Could not mark this mention as read. Try again." };
  }
}
