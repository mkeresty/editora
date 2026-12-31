"use server";

import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/server";
import { getApplicationUserId } from "@/lib/auth/profile";
import { createDocument, getDocumentForUser } from "@/lib/documents/server";
import { canEdit } from "@/lib/workspaces/access";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";

// Always create a separate document. A collaborator may have changed the
// original since this browser last saw it, even while the preview was open.
export async function recoverDraftAction(
  expectedUser: string,
  documentId: string,
  title: string,
  contentMd: string,
): Promise<string | null> {
  if (
    typeof title !== "string" ||
    typeof contentMd !== "string" ||
    Buffer.byteLength(contentMd) > MAX_MARKDOWN_BYTES
  )
    return null;
  const { data: session } = await getAuth().getSession();
  if (!session?.user) return null;
  const userId = await getApplicationUserId(session.user);
  if (userId !== expectedUser) return null;
  const source = await getDocumentForUser(userId, documentId);
  if (!source || !canEdit(source.role)) return null;
  const created = await createDocument({
    userId,
    workspaceId: source.workspaceId,
    title: (title.trim() || "Untitled") + " (recovered)",
    contentMd,
  });
  revalidatePath("/app", "layout");
  return created.id;
}
