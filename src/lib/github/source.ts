import { and, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { lookupDigest } from "@/db/encryption";
import { document, githubSource, workspaceMember } from "@/db/schema";
import { recordDocumentVersion } from "@/lib/history/record";
import { isUuid } from "@/lib/workspaces/access";

import { checkBranch, commitReviewedDraft, openReview } from "./publish";
import { GitHubImportError } from "./import";

type ImportedFile = {
  repositoryId: string;
  repository: string;
  branch: string;
  path: string;
  commitSha: string;
  blobSha: string;
  contentMd: string;
  title: string;
};

function owner(userId: string, workspaceId: string) {
  return and(
    eq(workspaceMember.userId, userId),
    eq(workspaceMember.workspaceId, workspaceId),
    eq(workspaceMember.role, "owner"),
  );
}

export async function canImportRepository(userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) return false;
  const [membership] = await db
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(owner(userId, workspaceId))
    .limit(1);
  return Boolean(membership);
}

// The provider has already resolved access and a commit-pinned file. Recheck
// ownership under lock after that network request and before any local writes.
export async function importRepositoryFile(
  userId: string,
  workspaceId: string,
  file: ImportedFile,
) {
  if (!isUuid(workspaceId)) return null;
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(owner(userId, workspaceId))
      .for("share");
    if (!membership) return null;
    const identity = JSON.stringify([
      workspaceId,
      file.repositoryId,
      file.branch,
      file.path,
    ]);
    const digest = lookupDigest("github_source.identity", identity);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${digest}))`);
    const [existing] = await tx
      .select({
        documentId: document.id,
        identity: githubSource.identity,
        title: document.title,
        blobSha: githubSource.blobSha,
        local: document.contentMd,
      })
      .from(githubSource)
      .innerJoin(document, eq(document.id, githubSource.documentId))
      .where(
        and(
          eq(githubSource.identityLookup, digest),
          eq(document.workspaceId, workspaceId),
        ),
      )
      .for("share");
    if (existing) {
      if (existing.identity !== identity)
        throw new Error("Source identity mismatch");
      return {
        created: false as const,
        documentId: existing.documentId,
        title: existing.title,
        upstreamChanged: existing.blobSha !== file.blobSha,
        local: existing.local,
      };
    }
    const [created] = await tx
      .insert(document)
      .values({
        workspaceId,
        title: file.title,
        contentMd: file.contentMd,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning({ id: document.id });
    await recordDocumentVersion(
      tx,
      {
        documentId: created.id,
        title: file.title,
        contentMd: file.contentMd,
        updatedBy: userId,
      },
      true,
    );
    await tx.insert(githubSource).values({
      documentId: created.id,
      identity,
      repository: file.repository,
      commitSha: file.commitSha,
      blobSha: file.blobSha,
    });
    return { created: true as const, documentId: created.id };
  });
}

// Pin the owner, source and saved document across the single bounded mutation.
// Preparation and all GitHub reads happen before taking any database locks.
export async function publishRepositoryFile(
  userId: string,
  workspaceId: string,
  token: string,
  receipt: string,
) {
  const review = openReview(userId, workspaceId, token, receipt);
  if (!(await canImportRepository(userId, workspaceId)))
    throw new GitHubImportError("Only the workspace owner can publish.");
  const ref = await checkBranch(token, review);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        identity: githubSource.identity,
        blob: githubSource.blobSha,
        draft: document.contentMd,
      })
      .from(githubSource)
      .innerJoin(document, eq(document.id, githubSource.documentId))
      .innerJoin(
        workspaceMember,
        eq(document.workspaceId, workspaceMember.workspaceId),
      )
      .where(
        and(owner(userId, workspaceId), eq(document.id, review.documentId)),
      )
      .for("update");
    if (
      !row ||
      row.blob !== review.blobSha ||
      row.identity !==
        JSON.stringify([
          workspaceId,
          review.repositoryId,
          review.branch,
          review.path,
        ])
    )
      throw new GitHubImportError(
        "Source or access changed. Compare the file again.",
      );
    const published = await commitReviewedDraft(token, review, ref, row.draft);
    await tx
      .update(githubSource)
      .set({ ...published, repository: review.repository })
      .where(eq(githubSource.documentId, review.documentId));
    return published.commitSha;
  });
}
