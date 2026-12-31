import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspace, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";
import { checkBranch, createReview } from "./publish";

vi.mock("./publish", async (original) => ({
  ...(await original<typeof import("./publish")>()),
  checkBranch: vi.fn(),
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "first GitHub publication",
  () => {
    const f = workspaceFixture();
    const github = vi.fn<typeof fetch>();
    const token = "test-publisher";
    const local = "# Saved draft\n";
    const commit = "a".repeat(40);
    const blob = "b".repeat(40);
    const target = () => ({
      repository: "demo/repo",
      repositoryId: "123",
      path: "notes/" + crypto.randomUUID() + ".md",
      branch: "main",
      commitSha: "c".repeat(40),
      blobSha: null,
    });
    const response = () =>
      Response.json({
        data: {
          createCommitOnBranch: {
            commit: { oid: commit, file: { oid: blob } },
          },
        },
      });
    beforeEach(() => {
      vi.stubGlobal(
        "fetch",
        github.mockReset().mockImplementation(async () => response()),
      );
      vi.mocked(checkBranch).mockReset().mockResolvedValue("ref");
    });
    afterEach(() => vi.unstubAllGlobals());

    async function note() {
      const { id } = await f.docs.createDocument({
        userId: f.editor,
        workspaceId: f.workspaceId,
        title: "Roadmap",
        contentMd: local,
      });
      const { publishRepositoryFile } = await import("./source");
      return {
        id,
        publish(destination = target(), as: string = f.owner) {
          const { receipt } = createReview(
            as,
            f.workspaceId,
            id,
            token,
            destination,
            local,
          );
          return publishRepositoryFile(as, f.workspaceId, token, receipt);
        },
      };
    }

    it("limits listing and preview to the owner and the unlinked workspace document", async () => {
      const { listUnlinkedNotes, readUnlinkedNote } = await import("./source");
      const { id } = await note();
      expect(await listUnlinkedNotes(f.owner, f.workspaceId)).toContainEqual({
        id,
        title: "Roadmap",
      });
      expect(await readUnlinkedNote(f.owner, f.workspaceId, id)).toEqual({
        title: "Roadmap",
        contentMd: local,
      });
      for (const actor of [f.editor, f.viewer, f.outsider]) {
        expect(await listUnlinkedNotes(actor, f.workspaceId)).toEqual([]);
        expect(await readUnlinkedNote(actor, f.workspaceId, id)).toBeNull();
      }
      const other = crypto.randomUUID();
      await f.db
        .insert(workspace)
        .values({
          id: other,
          name: "Separate",
          slug: other,
          createdBy: f.owner,
        });
      await f.db
        .insert(workspaceMember)
        .values({ workspaceId: other, userId: f.owner, role: "owner" });
      expect(await listUnlinkedNotes(f.owner, other)).toEqual([]);
      expect(await readUnlinkedNote(f.owner, other, id)).toBeNull();
      await f.docs.deleteDocumentForUser(f.owner, id);
      expect(await readUnlinkedNote(f.owner, f.workspaceId, id)).toBeNull();
      expect(
        await listUnlinkedNotes(f.owner, f.workspaceId),
      ).not.toContainEqual({ id, title: "Roadmap" });
    });

    it("links only after a confirmed commit and compares future imports against the same note", async () => {
      const { readUnlinkedNote, listUnlinkedNotes, importRepositoryFile } =
        await import("./source");
      const { id, publish } = await note();
      const file = target();
      github.mockRejectedValueOnce(new Error("disconnected"));
      await expect(publish(file)).rejects.toThrow(/Check GitHub/);
      expect(await readUnlinkedNote(f.owner, f.workspaceId, id)).not.toBeNull();
      expect(await publish(file)).toBe(commit);
      expect(await readUnlinkedNote(f.owner, f.workspaceId, id)).toBeNull();
      expect(
        await listUnlinkedNotes(f.owner, f.workspaceId),
      ).not.toContainEqual({ id, title: "Roadmap" });
      const [row] = await f.db.execute(
        sql`select identity,repository,commit_sha,blob_sha from github_source where document_id=${id}`,
      );
      for (const value of Object.values(row)) expect(value).toMatch(/^ed1:/);
      expect(
        await importRepositoryFile(f.owner, f.workspaceId, {
          ...file,
          title: "file",
          contentMd: local,
          commitSha: commit,
          blobSha: blob,
        }),
      ).toMatchObject({
        created: false,
        documentId: id,
        upstreamChanged: false,
        local,
      });
    });

    it("rejects access loss, deleted notes and changed Markdown before writing to GitHub", async () => {
      const { id, publish } = await note();
      const [role] = await f.db
        .insert(workspaceMember)
        .values({
          workspaceId: f.workspaceId,
          userId: f.newcomer,
          role: "owner",
        })
        .returning();
      vi.mocked(checkBranch).mockImplementationOnce(async () => {
        await f.db
          .delete(workspaceMember)
          .where(eq(workspaceMember.id, role.id));
        return "ref";
      });
      await expect(publish(target(), f.newcomer)).rejects.toThrow(
        /access changed/,
      );
      await f.docs.saveDocumentContent({
        userId: f.editor,
        documentId: id,
        contentMd: "Another edit",
      });
      await expect(publish()).rejects.toThrow(/draft/);
      await f.docs.deleteDocumentForUser(f.owner, id);
      await expect(publish()).rejects.toThrow(/access changed/);
      expect(github).not.toHaveBeenCalled();
    });

    it.each(["note", "path"])(
      "prevents two commits racing for one %s",
      async (collision) => {
        const a = await note();
        const b = collision === "note" ? a : await note();
        const file = target();
        const results = await Promise.allSettled([
          a.publish(file),
          b.publish(collision === "path" ? file : target()),
        ]);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(
          results.find((r) => r.status === "rejected")?.reason.message,
        ).toMatch(/already linked/);
        expect(github).toHaveBeenCalledTimes(1);
      },
    );
  },
);
