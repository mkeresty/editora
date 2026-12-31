import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { decryptField } from "@/db/encryption";
import { folder, workspace, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("GitHub directories", () => {
  const f = workspaceFixture();
  function target() {
    return {
      repository: "docs/handbook",
      repositoryId: "135",
      branch: "main",
      directory: "notes/" + crypto.randomUUID(),
    };
  }

  it("creates one encrypted mapping across simultaneous requests, without storing credentials or file lists", async () => {
    const { connectGithubDirectory, listGithubDirectories } =
      await import("./directories");
    const source = target();
    const supplied = {
      ...source,
      files: ["internal.md"],
      token: "not-a-real-token",
    };
    const connections = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        connectGithubDirectory(
          f.owner,
          i % 2 ? f.workspaceId : f.workspaceId.toUpperCase(),
          "Launch",
          supplied,
        ),
      ),
    );
    const [link] = connections;
    expect(connections).toEqual(
      Array(6).fill({ id: link.id, name: "Launch", ...source }),
    );
    const rows = await f.db.execute<{ name: string; github_directory: string }>(
      sql`select name, github_directory from folder where id=${link.id}`,
    );
    expect(rows[0].name).toMatch(/^ed1:/);
    expect(rows[0].github_directory).toMatch(/^ed1:/);
    expect(
      JSON.parse(
        decryptField("folder.github_directory", rows[0].github_directory),
      ),
    ).toEqual({ workspaceId: f.workspaceId, ...source });
    const renamed = await connectGithubDirectory(
      f.owner,
      f.workspaceId,
      "New name",
      { ...source, repository: "docs/new-name" },
    );
    expect(renamed).toEqual({ ...link, repository: "docs/new-name" });
    expect(await listGithubDirectories(f.owner, f.workspaceId)).toContainEqual(
      renamed,
    );
  });

  it("keeps distinct directory, repository and branch connections in one workspace", async () => {
    const { connectGithubDirectory, listGithubDirectories } =
      await import("./directories");
    const src = target();
    const inputs = [
      src,
      { ...src, branch: "draft" },
      { ...src, directory: "" },
      { ...src, repositoryId: "299", repository: "docs/project" },
    ];
    const links = await Promise.all(
      inputs.map((dest) =>
        connectGithubDirectory(f.owner, f.workspaceId, "Notes", dest),
      ),
    );
    expect(new Set(links.map((link) => link.id)).size).toBe(inputs.length);
    expect(await listGithubDirectories(f.owner, f.workspaceId)).toEqual(
      expect.arrayContaining(links),
    );
  });

  it("restricts metadata and changes to owners, including when the same owner controls another workspace", async () => {
    const {
      connectGithubDirectory,
      disconnectGithubDirectory,
      listGithubDirectories,
      parseGithubDirectory,
    } = await import("./directories");
    const source = target();
    const mapping = await connectGithubDirectory(
      f.owner,
      f.workspaceId,
      "Team docs",
      source,
    );
    for (const id of [f.editor, f.viewer, f.outsider]) {
      expect(await listGithubDirectories(id, f.workspaceId)).toEqual([]);
      await expect(
        connectGithubDirectory(id, f.workspaceId, "Notes", source),
      ).rejects.toThrow(/owner/);
      expect(
        await disconnectGithubDirectory(id, f.workspaceId, mapping.id),
      ).toBe(false);
    }
    const second = crypto.randomUUID();
    await f.db
      .insert(workspace)
      .values({ id: second, name: "Other", slug: second, createdBy: f.owner });
    await f.db
      .insert(workspaceMember)
      .values({ workspaceId: second, userId: f.owner, role: "owner" });
    expect(await listGithubDirectories(f.owner, second)).toEqual([]);
    expect(await disconnectGithubDirectory(f.owner, second, mapping.id)).toBe(
      false,
    );
    const [row] = await f.db
      .select()
      .from(folder)
      .where(eq(folder.id, mapping.id));
    expect(parseGithubDirectory(second, row)).toBeNull();
    expect(parseGithubDirectory(f.workspaceId, row)).toEqual(mapping);
    expect(
      parseGithubDirectory(f.workspaceId, { ...row, githubDirectory: "{" }),
    ).toBeNull();
    const another = await connectGithubDirectory(
      f.owner,
      second,
      "Other",
      source,
    );
    expect(another.id).not.toBe(mapping.id);
    expect(await listGithubDirectories(f.owner, second)).toEqual([another]);
  });

  it("rolls back mixed revisions, blocks folder deletion and preserves linked drafts on repeat selection", async () => {
    const { connectGithubDirectory, disconnectGithubDirectory } =
      await import("./directories");
    const { importDirectoryFiles, linkedDirectoryNotes } =
      await import("./source");
    const link = await connectGithubDirectory(
      f.owner,
      f.workspaceId,
      "Scope",
      target(),
    );
    const file = (name: string) => ({
      ...link,
      path: link.directory + "/" + name + ".md",
      title: name,
      contentMd: "Saved " + name,
      commitSha: "1".repeat(40),
      blobSha: "2".repeat(40),
    });
    const batch = [file("a"), file("z")];
    const add = (userId = f.owner, files = batch) =>
      importDirectoryFiles(
        userId,
        f.workspaceId,
        link,
        batch[0].commitSha,
        files,
      );
    const links = () =>
      linkedDirectoryNotes(
        f.owner,
        f.workspaceId,
        link,
        batch.map((note) => note.path),
      );
    await expect(
      f.docs.deleteFolderForUser(f.editor, link.id),
    ).rejects.toThrow();
    await expect(add(f.editor)).rejects.toThrow();
    for (const change of [
      { commitSha: "a".repeat(40) },
      { repositoryId: "49" },
      { path: link.directory + "-other/outside.md" },
    ]) {
      await expect(
        add(f.owner, [batch[0], { ...batch[1], ...change }]),
      ).rejects.toThrow();
      expect(await links()).toHaveLength(0);
    }
    const first = await add();
    expect(await links()).toHaveLength(2);
    const again = await add(
      f.owner,
      batch.map((note) => ({ ...note, contentMd: "Incoming" })),
    );
    expect(again).toEqual(first);
    const kept = await f.docs.getDocumentForUser(f.owner, first[0].documentId);
    expect(kept?.contentMd).toBe("Saved a");
    await disconnectGithubDirectory(f.owner, f.workspaceId, link.id);
    await expect(add()).rejects.toThrow();
    expect(await links()).toHaveLength(2);
  });

  it("disconnects the mapping but keeps imported notes in their collection", async () => {
    const {
      connectGithubDirectory,
      disconnectGithubDirectory,
      listGithubDirectories,
    } = await import("./directories");
    const link = await connectGithubDirectory(
      f.owner,
      f.workspaceId,
      "Manual",
      target(),
    );
    const doc = await f.docs.createDocument({
      workspaceId: f.workspaceId,
      userId: f.owner,
      folderId: link.id,
      title: "Introduction",
    });
    expect(
      await disconnectGithubDirectory(f.owner, f.workspaceId, link.id),
    ).toBe(true);
    expect(
      await disconnectGithubDirectory(f.owner, f.workspaceId, link.id),
    ).toBe(false);
    expect(
      await listGithubDirectories(f.owner, f.workspaceId),
    ).not.toContainEqual(link);
    const tree = await f.docs.listWorkspaceTree(f.viewer, f.workspaceId);
    expect(tree.folders).toContainEqual(
      expect.objectContaining({ id: link.id, name: "Manual" }),
    );
    expect(tree.documents).toContainEqual(
      expect.objectContaining({ id: doc.id, folderId: link.id }),
    );
    const [row] = await f.db
      .select()
      .from(folder)
      .where(eq(folder.id, link.id));
    expect(row.githubDirectory).toBeNull();
  });
});
