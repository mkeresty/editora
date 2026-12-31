import { and, asc, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { folder, workspaceMember } from "@/db/schema";
import { isUuid } from "@/lib/workspaces/access";

import { GitHubImportError } from "./import";

type DirectorySource = {
  repositoryId: string;
  repository: string;
  branch: string;
  directory: string;
};
export type GithubDirectory = DirectorySource & { id: string; name: string };

const fields = {
  id: folder.id,
  name: folder.name,
  githubDirectory: folder.githubDirectory,
};

function owner(userId: string, workspaceId: string) {
  return and(
    eq(workspaceMember.userId, userId),
    eq(workspaceMember.workspaceId, workspaceId),
    eq(workspaceMember.role, "owner"),
  );
}

// Keep the persisted shape independent of any extra fields on a GitHub
// response. In particular, never copy tokens or a cached file listing.
function sourceFields(source: DirectorySource): DirectorySource {
  const { repositoryId, repository, branch, directory } = source;
  if (
    typeof repositoryId !== "string" ||
    !repositoryId ||
    typeof repository !== "string" ||
    !repository ||
    typeof branch !== "string" ||
    !branch ||
    typeof directory !== "string" ||
    (directory &&
      directory
        .split("/")
        .some((part) => !part || part === "." || part === ".."))
  )
    throw new GitHubImportError("Invalid GitHub directory.");
  return { repositoryId, repository, branch, directory };
}

export function parseGithubDirectory(
  workspaceId: string,
  row: { id: string; name: string; githubDirectory: string | null },
): GithubDirectory | null {
  if (!row.githubDirectory) return null;
  try {
    const stored = JSON.parse(row.githubDirectory);
    if (stored?.workspaceId !== workspaceId.toLowerCase()) return null;
    return { id: row.id, name: row.name, ...sourceFields(stored) };
  } catch {
    return null;
  }
}

export async function listGithubDirectories(
  userId: string,
  workspaceId: string,
): Promise<GithubDirectory[]> {
  if (!isUuid(workspaceId)) return [];
  const rows = await db
    .select(fields)
    .from(folder)
    .innerJoin(
      workspaceMember,
      eq(workspaceMember.workspaceId, folder.workspaceId),
    )
    .where(and(owner(userId, workspaceId), isNotNull(folder.githubDirectory)))
    .orderBy(asc(folder.createdAt), asc(folder.id));
  return rows.flatMap((row) => parseGithubDirectory(workspaceId, row) ?? []);
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// A directory can have several owners racing to connect it. Serialize
// changes per workspace before looking for a match in encrypted metadata.
export async function lockOwner(tx: Transaction, userId: string, workspaceId: string) {
  const [member] = await tx
    .select({ id: workspaceMember.id })
    .from(workspaceMember)
    .where(owner(userId, workspaceId))
    .for("share");
  if (!member) return false;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('github-directory'), hashtext(${workspaceId.toLowerCase()}))`,
  );
  return true;
}

// Only pass a resolved repository and branch from the authenticated listing.
export async function connectGithubDirectory(
  userId: string,
  workspaceId: string,
  name: string,
  source: DirectorySource,
): Promise<GithubDirectory> {
  if (!isUuid(workspaceId) || typeof name !== "string" || !name.trim())
    throw new GitHubImportError("Choose a workspace and collection name.");
  const target = sourceFields(source);
  const githubDirectory = JSON.stringify({
    workspaceId: workspaceId.toLowerCase(),
    ...target,
  });
  return db.transaction(async (tx) => {
    if (!(await lockOwner(tx, userId, workspaceId)))
      throw new GitHubImportError(
        "Only a workspace owner can connect a GitHub directory.",
      );
    const rows = await tx
      .select(fields)
      .from(folder)
      .where(
        and(
          eq(folder.workspaceId, workspaceId),
          isNotNull(folder.githubDirectory),
        ),
      );
    for (const row of rows) {
      const existing = parseGithubDirectory(workspaceId, row);
      if (
        existing?.repositoryId === target.repositoryId &&
        existing.branch === target.branch &&
        existing.directory === target.directory
      ) {
        // Repository renames preserve identity and the local collection name.
        if (existing.repository !== target.repository) {
          await tx
            .update(folder)
            .set({ githubDirectory })
            .where(eq(folder.id, row.id));
        }
        return { id: row.id, name: row.name, ...target };
      }
    }
    const [created] = await tx
      .insert(folder)
      .values({
        workspaceId,
        name: name.trim(),
        githubDirectory,
        createdBy: userId,
      })
      .returning({ id: folder.id, name: folder.name });
    return { ...created, ...target };
  });
}

export async function disconnectGithubDirectory(
  userId: string,
  workspaceId: string,
  folderId: string,
): Promise<boolean> {
  if (!isUuid(workspaceId) || !isUuid(folderId)) return false;
  return db.transaction(async (tx) => {
    if (!(await lockOwner(tx, userId, workspaceId))) return false;
    const [cleared] = await tx
      .update(folder)
      .set({ githubDirectory: null, githubSync: null })
      .where(
        and(
          eq(folder.workspaceId, workspaceId),
          eq(folder.id, folderId),
          isNotNull(folder.githubDirectory),
        ),
      )
      .returning({ id: folder.id });
    return Boolean(cleared);
  });
}
