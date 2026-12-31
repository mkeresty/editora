import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { draftKeyFor } from "@/features/editor/draft-key";
import { BrowserEditor } from "@/features/editor/browser-editor";
import { getWorkspaceContext } from "@/lib/workspaces/context";
import { getDocumentForUser } from "@/lib/documents/server";
import { githubConfigured } from "@/lib/github/auth";
import { linkedGithubFileUrl } from "@/lib/github/source";
import { copyeditHostFor } from "@/lib/suggestions/access";

type PageProps = { params: Promise<{ documentId: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { userId } = await getWorkspaceContext();
  const { documentId } = await params;
  const doc = await getDocumentForUser(userId, documentId);
  return { title: doc?.title ?? "Document" };
}

export default async function DocumentPage({ params }: PageProps) {
  const { userId, user } = await getWorkspaceContext();
  const { documentId } = await params;
  const doc = await getDocumentForUser(userId, documentId);
  if (!doc) notFound();

  return (
    <BrowserEditor
      recoveryKey={draftKeyFor(userId, doc.id, doc.role)}
      user={{ id: userId, name: user.name }}
      document={{
        id: doc.id,
        role: doc.role,
        suggestionHost: copyeditHostFor(doc),
        title: doc.title,
        contentMd: doc.contentMd,
        folderName: doc.folderName,
        syncing: doc.syncing,
        githubFileUrl:
          doc.role === "owner" && githubConfigured(doc.workspaceId)
            ? await linkedGithubFileUrl(userId, doc.workspaceId, doc.id)
            : null,
        authorName: doc.authorName,
        updatedAt: doc.updatedAt,
      }}
    />
  );
}
