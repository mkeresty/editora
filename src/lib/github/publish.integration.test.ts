import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { githubSource, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";
import { createReview } from "./publish";
import { readGithubMarkdown } from "./import";

vi.mock("./import", async (original) => ({
  ...(await original<typeof import("./import")>()),
  readGithubMarkdown: vi.fn(),
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)("reviewed publication", () => {
  const f = workspaceFixture();
  const token = "ghu_writer";
  const local = "New draft €\n";
  const github = vi.fn<typeof fetch>();
  const head = "a".repeat(40);
  const newHead = "c".repeat(40);
  const newBlob = "d".repeat(40);
  const branch = {
    databaseId: 203,
    ref: { id: "branch-id", target: { oid: head } },
  };
  const mutation = {
    createCommitOnBranch: { commit: { oid: newHead, file: { oid: newBlob } } },
  };
  const source = () => ({
    repositoryId: "203",
    repository: "example/test",
    branch: "main",
    path: crypto.randomUUID() + ".md",
    title: "Draft",
    contentMd: "Old draft",
    commitSha: head,
    blobSha: "b".repeat(40),
  });
  beforeEach(() => {
    vi.stubGlobal("fetch", github);
    github.mockReset().mockRejectedValue(new Error("unexpected fetch"));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  async function setup() {
    const { importRepositoryFile, publishRepositoryFile } =
      await import("./source");
    const file = source();
    const { documentId } = (await importRepositoryFile(
      f.owner,
      f.workspaceId,
      file,
    ))!;
    await f.docs.saveDocumentContent({
      userId: f.owner,
      documentId,
      contentMd: local,
    });
    vi.mocked(readGithubMarkdown).mockReset().mockResolvedValue(file);
    const { receipt } = createReview(
      f.owner,
      f.workspaceId,
      documentId,
      token,
      file,
      local,
    );
    function publish(input = receipt, as = f.owner, auth = token) {
      return publishRepositoryFile(as, f.workspaceId, auth, input);
    }
    async function saved() {
      return (
        await f.db
          .select()
          .from(githubSource)
          .where(eq(githubSource.documentId, documentId))
      )[0];
    }
    return { publish, saved, receipt, documentId, file };
  }

  it("commits only the reviewed file to the verified branch and advances its encrypted baseline once", async () => {
    const { publish, saved, file, documentId } = await setup();
    github
      .mockResolvedValueOnce(Response.json({ data: { repository: branch } }))
      .mockResolvedValueOnce(Response.json({ data: mutation }));
    expect(await publish()).toBe(newHead);
    expect(readGithubMarkdown).toHaveBeenCalledWith(
      token,
      expect.objectContaining({
        repository: file.repository,
        branch: file.branch,
        path: file.path,
      }),
      true,
    );
    expect(github).toHaveBeenCalledTimes(2);
    const [url, request] = github.mock.calls[1];
    expect(url).toBe("https://api.github.com/graphql");
    expect(request).toMatchObject({
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: "Bearer " + token },
    });
    const body = JSON.parse(String(request?.body));
    expect(body.query).toContain("createCommitOnBranch");
    expect(body.variables.input).toEqual({
      branch: { id: branch.ref.id },
      expectedHeadOid: head,
      message: { headline: "Update Markdown from Editora" },
      fileChanges: {
        additions: [
          { path: file.path, contents: Buffer.from(local).toString("base64") },
        ],
      },
    });
    expect(await saved()).toMatchObject({
      blobSha: newBlob,
      commitSha: newHead,
    });
    expect(await f.docs.getDocumentForUser(f.owner, documentId)).toMatchObject({
      contentMd: local,
    });
    github.mockResolvedValueOnce(
      Response.json({ data: { repository: branch } }),
    );
    await expect(publish()).rejects.toThrow(/Source or access/);
    expect(github).toHaveBeenCalledTimes(3);
  });

  it("rejects stale drafts, swapped credentials, revoked membership and invalid receipts before writing", async () => {
    const { publish, file, receipt, documentId } = await setup();
    for (const actor of [f.viewer, f.editor, f.outsider]) {
      await expect(publish(receipt, actor)).rejects.toThrow(/Review expired/);
      const review = createReview(
        actor,
        f.workspaceId,
        documentId,
        token,
        file,
        local,
      );
      await expect(publish(review.receipt, actor)).rejects.toThrow(/owner/);
    }
    await expect(publish(receipt + "bad")).rejects.toThrow(/Review expired/);
    await expect(publish(receipt, f.owner, "other-token")).rejects.toThrow(
      /Review expired/,
    );
    expect(readGithubMarkdown).not.toHaveBeenCalled();
    await f.docs.saveDocumentContent({
      userId: f.editor,
      documentId,
      contentMd: "new edit",
    });
    github.mockResolvedValueOnce(
      Response.json({ data: { repository: branch } }),
    );
    await expect(publish()).rejects.toThrow(/draft/);
    vi.setSystemTime(Date.now() + 301_000);
    await expect(publish()).rejects.toThrow(/Review expired/);
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("rechecks the workspace owner after upstream verification", async () => {
    const { file, documentId, publish } = await setup();
    const [role] = await f.db
      .insert(workspaceMember)
      .values({ workspaceId: f.workspaceId, userId: f.newcomer, role: "owner" })
      .returning();
    const receipt = createReview(
      f.newcomer,
      f.workspaceId,
      documentId,
      token,
      file,
      local,
    ).receipt;
    github.mockImplementationOnce(async () => {
      await f.db.delete(workspaceMember).where(eq(workspaceMember.id, role.id));
      return Response.json({ data: { repository: branch } });
    });
    await expect(publish(receipt, f.newcomer)).rejects.toThrow(
      /Source or access/,
    );
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("refuses a changed upstream, a replaced repository and a moving ref", async () => {
    const { publish, file } = await setup();
    for (const change of [
      { repositoryId: "99" },
      { repository: "new/name" },
      { commitSha: newHead },
      { blobSha: newBlob },
    ]) {
      vi.mocked(readGithubMarkdown).mockResolvedValueOnce({
        ...file,
        ...change,
      });
      await expect(publish()).rejects.toThrow(/branch or access/);
    }
    expect(github).not.toHaveBeenCalled();
    for (const change of [
      { databaseId: 333 },
      { ref: { id: "branch-id", target: { oid: newHead } } },
    ]) {
      github.mockResolvedValueOnce(
        Response.json({ data: { repository: { ...branch, ...change } } }),
      );
      await expect(publish()).rejects.toThrow(/branch or access/);
    }
    expect(github).toHaveBeenCalledTimes(2);
  });

  it("does not retry uncertain writes or advance the local source after GraphQL errors", async () => {
    const { publish, saved, file } = await setup();
    github
      .mockResolvedValueOnce(Response.json({ data: { repository: branch } }))
      .mockResolvedValueOnce(
        Response.json({
          data: mutation,
          errors: [{ message: "private upstream rejection" }],
        }),
      );
    await expect(publish()).rejects.toThrow(/Check GitHub/);
    expect(github).toHaveBeenCalledTimes(2);
    expect(await saved()).toMatchObject({
      blobSha: file.blobSha,
      commitSha: head,
    });
  });
});
