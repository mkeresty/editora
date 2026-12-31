"use server";

import { revalidatePath } from "next/cache";

import { getApplicationUserId } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";
import { createDocument } from "@/lib/documents/server";
import { readMarkdownFile } from "./markdown-file";

export async function importMarkdownAction(
  workspaceId: string,
  form: FormData,
) {
  try {
    const { data: session } = await getAuth().getSession();
    if (!session?.user)
      return { ok: false, error: "Sign in to import a document." } as const;
    const file = await readMarkdownFile(form);
    if (!file.ok) return file;
    const created = await createDocument({
      userId: await getApplicationUserId(session.user),
      workspaceId,
      title: file.title,
      contentMd: file.contentMd,
    });
    revalidatePath("/app", "layout");
    return { ok: true, documentId: created.id } as const;
  } catch {
    return {
      ok: false,
      error:
        "Could not import the document. Check your workspace access and try again.",
    } as const;
  }
}
