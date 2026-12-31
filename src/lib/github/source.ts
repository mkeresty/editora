import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { lookupDigest } from "@/db/encryption";
import { document, folder, githubSource, workspaceMember } from "@/db/schema";
import { githubRepositoryUrl } from "@/features/github/github-url";
import { recordDocumentVersion } from "@/lib/history/record";
import { isUuid } from "@/lib/workspaces/access";

import { checkBranch, commitReviewedDraft, openReview } from "./publish";
import { parseGithubDirectory, type GithubDirectory } from "./directories";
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

function unlinkedOwner(userId: string, workspaceId: string) {
  return and(owner(userId, workspaceId), isNull(githubSource.documentId));
}

export async function listUnlinkedNotes(userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) return [];
  return db
    .select({ id: document.id, title: document.title })
    .from(document)
    .innerJoin(
      workspaceMember,
      eq(document.workspaceId, workspaceMember.workspaceId),
    )
    .leftJoin(githubSource, eq(document.id, githubSource.documentId))
    .where(unlinkedOwner(userId, workspaceId))
    .orderBy(desc(document.updatedAt), document.id);
}

export async function readUnlinkedNote(
  userId: string,
  workspaceId: string,
  documentId: string,
) {
  if (!isUuid(workspaceId) || !isUuid(documentId)) return null;
  const [note] = await db
    .select({ title: document.title, contentMd: document.contentMd })
    .from(document)
    .innerJoin(
      workspaceMember,
      eq(document.workspaceId, workspaceMember.workspaceId),
    )
    .leftJoin(githubSource, eq(document.id, githubSource.documentId))
    .where(and(unlinkedOwner(userId, workspaceId), eq(document.id, documentId)))
    .limit(1);
  return note ?? null;
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Destination = Pick<ImportedFile, "repositoryId" | "branch" | "path">;

function sourceIdentity(workspaceId: string, file: Destination) {
  return JSON.stringify([
    workspaceId,
    file.repositoryId,
    file.branch,
    file.path,
  ]);
}

export async function linkedGithubFileUrl(
  userId: string,
  workspaceId: string,
  documentId: string,
) {
  if (!isUuid(workspaceId) || !isUuid(documentId)) return null;
  // Sharing the imported note does not grant access to its repository metadata.
  const [source] = await db
    .select({
      repository: githubSource.repository,
      identity: githubSource.identity,
    })
    .from(githubSource)
    .innerJoin(document, eq(document.id, githubSource.documentId))
    .innerJoin(
      workspaceMember,
      eq(document.workspaceId, workspaceMember.workspaceId),
    )
    .where(and(owner(userId, workspaceId), eq(document.id, documentId)))
    .limit(1);
  if (!source) return null;

  try {
    const identity: unknown = JSON.parse(source.identity);
    if (!Array.isArray(identity) || identity.length !== 4) return null;
    const [workspace, repoId, branch, path] = identity;
    if (
      workspace !== workspaceId ||
      typeof repoId !== "string" ||
      !/^[1-9]\d*$/.test(repoId) ||
      typeof branch !== "string" ||
      typeof path !== "string"
    )
      return null;
    return githubRepositoryUrl(source.repository, {
      branch,
      path,
      kind: "blob",
    });
  } catch {
    return null;
  }
}

export async function linkedDirectoryNotes(
  userId: string,
  workspaceId: string,
  connection: GithubDirectory,
  files: string[],
) {
  if (!files.length) return [];
  const identities = new Map(
    files.map((path) => [
      sourceIdentity(workspaceId, { ...connection, path }),
      path,
    ]),
  );
  const digests = Array.from(identities.keys(), (identity) =>
    lookupDigest("github_source.identity", identity),
  );
  const rows = await db
    .select({
      documentId: githubSource.documentId,
      identity: githubSource.identity,
    })
    .from(githubSource)
    .innerJoin(document, eq(githubSource.documentId, document.id))
    .innerJoin(
      workspaceMember,
      eq(workspaceMember.workspaceId, document.workspaceId),
    )
    .where(
      and(
        owner(userId, workspaceId),
        inArray(githubSource.identityLookup, digests),
      ),
    );
  return rows.flatMap((row) => {
    const path = identities.get(row.identity);
    return path ? [{ documentId: row.documentId, path }] : [];
  });
}

// Import and first publication can compete for the same file, even before
// a mapping exists to lock. Always lock membership before the destination.
export async function lockDestination(
  tx: Transaction,
  userId: string,
  workspaceId: string,
  file: Destination,
) {
  const [membership] = await tx
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(owner(userId, workspaceId))
    .for("share");
  if (!membership) return null;
  const identity = sourceIdentity(workspaceId, file);
  const digest = lookupDigest("github_source.identity", identity);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${digest}))`);
  return { identity, digest };
}

// The provider has already resolved access and a commit-pinned file. Recheck
// ownership under lock after that network request and before any local writes.
export async function importRepositoryFile(
  userId: string,
  workspaceId: string,
  file: ImportedFile,
) {
  if (!isUuid(workspaceId)) return null;
  return db.transaction((tx) => importFile(tx, userId, workspaceId, file));
}

export async function importFile(
  tx: Transaction,
  userId: string,
  workspaceId: string,
  file: ImportedFile,
  folderId?: string,
) {
  const target = await lockDestination(tx, userId, workspaceId, file);
  if (!target) return null;
  const { identity, digest } = target;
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
      folderId,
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
}

// Fetch and validate the entire selection before starting a transaction. Recheck
// the stored connection and role under lock, then apply a stable lock order.
// Existing notes keep their edits and location even on overlapping imports.
export async function importDirectoryFiles(
  userId: string,
  workspaceId: string,
  connection: GithubDirectory,
  commitSha: string,
  files: ImportedFile[],
) {
  if (
    !isUuid(workspaceId) ||
    !isUuid(connection.id) ||
    files.length < 1 ||
    files.length > 10 ||
    new Set(files.map((f) => f.path)).size !== files.length
  )
    throw new GitHubImportError("Select between one and ten different files.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: folder.id,
        name: folder.name,
        githubDirectory: folder.githubDirectory,
      })
      .from(folder)
      .innerJoin(
        workspaceMember,
        eq(workspaceMember.workspaceId, folder.workspaceId),
      )
      .where(and(owner(userId, workspaceId), eq(folder.id, connection.id)))
      .for("share");
    const current = row && parseGithubDirectory(workspaceId, row);
    if (!current)
      throw new GitHubImportError("This folder is no longer connected.");
    const prefix = current.directory ? current.directory + "/" : "";
    const imported = [];
    for (const file of [...files].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    )) {
      if (
        file.repositoryId !== current.repositoryId ||
        file.repository !== current.repository ||
        file.branch !== current.branch ||
        file.commitSha !== commitSha ||
        !file.path.startsWith(prefix) ||
        file.path
          .split("/")
          .some((part) => !part || part === "." || part === "..")
      )
        throw new GitHubImportError(
          "The folder or branch changed. Refresh the file list.",
        );
      const result = await importFile(
        tx,
        userId,
        workspaceId,
        file,
        current.id,
      );
      if (!result)
        throw new GitHubImportError(
          "Workspace access changed. Reload and try again.",
        );
      imported.push({ path: file.path, documentId: result.documentId });
    }
    return imported;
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
    if (review.blobSha === null) {
      const target = await lockDestination(tx, userId, workspaceId, review);
      if (!target)
        throw new GitHubImportError(
          "Source or access changed. Review the note again.",
        );
      const [note] = await tx
        .select({ draft: document.contentMd })
        .from(document)
        .where(
          and(
            eq(document.workspaceId, workspaceId),
            eq(document.id, review.documentId),
          ),
        )
        .for("update");
      if (!note)
        throw new GitHubImportError(
          "Source or access changed. Review the note again.",
        );
      // A second tab may have linked this note to a *different* path while
      // we waited for the note lock. Use a fresh statement to see its commit.
      const [mapped] = await tx
        .select({ id: githubSource.id })
        .from(githubSource)
        .where(
          or(
            eq(githubSource.documentId, review.documentId),
            eq(githubSource.identityLookup, target.digest),
          ),
        )
        .limit(1);
      if (mapped)
        throw new GitHubImportError(
          "The note or destination is already linked. Compare the linked file instead.",
        );
      const published = await commitReviewedDraft(
        token,
        review,
        ref,
        note.draft,
      );
      await tx.insert(githubSource).values({
        ...published,
        repository: review.repository,
        identity: target.identity,
        documentId: review.documentId,
      });
      return published.commitSha;
    }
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
      row.identity !== sourceIdentity(workspaceId, review)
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
