import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { documentVersion, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("GitHub import mapping", () => {
  const f = workspaceFixture();
  const file = {
    repositoryId: "1024",
    repository: "test/repo",
    branch: "main",
    path: "docs/test.md",
    commitSha: "b".repeat(40),
    blobSha: "c".repeat(40),
    contentMd: "# Original\n",
    title: "test",
  };

  it("rechecks ownership after fetch and denies editors, viewers and former owners", async () => {
    const { canImportRepository, importRepositoryFile } =
      await import("./source");
    for (const id of [f.editor, f.viewer, f.outsider]) {
      expect(await canImportRepository(id, f.workspaceId)).toBe(false);
      expect(await importRepositoryFile(id, f.workspaceId, file)).toBeNull();
    }
    const [role] = await f.db
      .insert(workspaceMember)
      .values({ workspaceId: f.workspaceId, userId: f.newcomer, role: "owner" })
      .returning();
    expect(await canImportRepository(f.newcomer, f.workspaceId)).toBe(true);
    await f.db.delete(workspaceMember).where(eq(workspaceMember.id, role.id));
    expect(
      await importRepositoryFile(f.newcomer, f.workspaceId, file),
    ).toBeNull();
  });

  it("links only owners to the exact branch and file of a linked note", async () => {
    const { importRepositoryFile, linkedGithubFileUrl } =
      await import("./source");
    const note = await importRepositoryFile(f.owner, f.workspaceId, {
      ...file,
      branch: "drafts/next",
      path: "docs/Précis #2?.md",
    });
    const id = note!.documentId;
    expect(await linkedGithubFileUrl(f.owner, f.workspaceId, id)).toBe(
      "https://github.com/test/repo/blob/drafts/next/docs/Pr%C3%A9cis%20%232%3F.md",
    );
    for (const userId of [f.editor, f.viewer, f.outsider]) {
      expect(await linkedGithubFileUrl(userId, f.workspaceId, id)).toBeNull();
    }
    expect(
      await linkedGithubFileUrl(f.owner, crypto.randomUUID(), id),
    ).toBeNull();
    expect(
      await linkedGithubFileUrl(f.owner, f.workspaceId, await f.newDocument()),
    ).toBeNull();
  });

  it("maps a stable repo ID and exact path once and preserves later local edits", async () => {
    const { importRepositoryFile } = await import("./source");
    const run = (overrides: Partial<typeof file> = {}) =>
      importRepositoryFile(f.owner, f.workspaceId, { ...file, ...overrides });
    const results = await Promise.all([run(), run(), run()]);
    expect(results.filter((r) => r?.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r?.documentId)).size).toBe(1);
    const id = results[0]!.documentId;
    const [version] = await f.db
      .select()
      .from(documentVersion)
      .where(eq(documentVersion.documentId, id));
    expect(version).toMatchObject({
      versionNumber: 1,
      contentMd: file.contentMd,
      createdBy: f.owner,
    });
    const [stored] = await f.db.execute(
      sql`select identity,repository,commit_sha,blob_sha from github_source where document_id=${id}`,
    );
    for (const column of Object.values(stored)) expect(column).toMatch(/^ed1:/);
    await f.docs.saveDocumentContent({
      userId: f.editor,
      documentId: id,
      contentMd: "Local draft",
    });
    expect(
      await run({
        repository: "renamed/repo",
        blobSha: "e".repeat(40),
        contentMd: "Remote draft",
      }),
    ).toMatchObject({
      created: false,
      documentId: id,
      upstreamChanged: true,
      local: "Local draft",
    });
    expect(await f.docs.getDocumentForUser(f.owner, id)).toMatchObject({
      contentMd: "Local draft",
    });
    expect((await run({ branch: "next" }))?.documentId).not.toBe(id);
    expect((await run({ path: "docs/Test.md" }))?.documentId).not.toBe(id);
    await f.docs.deleteDocumentForUser(f.owner, id);
    expect(await run()).toMatchObject({ created: true });
  });
});
