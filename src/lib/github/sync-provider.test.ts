import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";
import { GitHubImportError } from "./import";
import { syncCommit, syncRead, syncTree } from "./sync-provider";

const request = vi.fn<typeof fetch>();
const token = "publisher";
const source = {
  repository: "org/docs",
  repositoryId: "123",
  branch: "team/main",
  directory: "notes",
};
const head = "a".repeat(40);
const root = "b".repeat(40);
const subtree = "c".repeat(40);
const next = "d".repeat(40);
const text = "\uFEFF# café  \r\n";
const bytes = Buffer.from(text);
const sha = createHash("sha1")
  .update("blob " + bytes.length + "\0")
  .update(bytes)
  .digest("hex");
const blob = {
  sha,
  size: bytes.length,
  encoding: "base64",
  content: bytes.toString("base64"),
};
const installation = {
  id: 1,
  account: { login: "org" },
  permissions: { contents: "write" },
};
const repo = { id: 123, full_name: "org/docs", permissions: { push: true } };
const tip = {
  name: source.branch,
  commit: { sha: head, commit: { tree: { sha: root } } },
};
const dir = { path: "notes", type: "tree", mode: "040000", sha: subtree };
const file = {
  path: "one.md",
  type: "blob",
  mode: "100644",
  size: bytes.length,
  sha,
};
const listing = { sha: subtree, truncated: false, tree: [file] };
const change = { path: "notes/one.md", contentMd: "draft" };
const ref = {
  data: {
    repository: { databaseId: 123, ref: { id: "ref", target: { oid: head } } },
  },
};

function respond(...values: unknown[]) {
  for (const value of values)
    request.mockResolvedValueOnce(Response.json(value));
}
function access(grant: unknown = installation, repository: unknown = repo) {
  respond(
    { total_count: 1, installations: [grant] },
    { total_count: 1, repositories: [repository] },
  );
}
function snapshot(tree: unknown = listing) {
  access();
  respond(tip, { sha: root, truncated: false, tree: [dir] }, tree);
}
beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("private diagnostic"));
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());

describe("automatic GitHub folder sync", () => {
  it("pins a recursive Markdown listing without downloading contents", async () => {
    snapshot({
      ...listing,
      tree: [
        file,
        { ...file, path: "a/b.MARKDOWN" },
        { ...file, path: "photo.png" },
        { ...file, path: "huge.md", size: MAX_MARKDOWN_BYTES + 1 },
        { ...file, path: "link.md", mode: "120000" },
        { ...file, path: "script.md", mode: "100755" },
        { ...file, path: "module.md", mode: "160000", type: "commit" },
      ],
    });
    await expect(syncTree(token, source)).resolves.toEqual({
      commitSha: head,
      files: [
        { path: "notes/a/b.MARKDOWN", blobSha: sha },
        { path: "notes/one.md", blobSha: sha },
      ],
    });
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      [
        "/user/installations?per_page=100&page=1",
        "/user/installations/1/repositories?per_page=100&page=1",
        "/repos/org/docs/branches/team%2Fmain",
        "/repos/org/docs/git/trees/" + root,
        "/repos/org/docs/git/trees/" + subtree + "?recursive=1",
      ].map((path) => "https://api.github.com" + path),
    );
  });
  it.each([
    [{ ...installation, permissions: { contents: "read" } }, repo],
    [installation, { ...repo, permissions: { push: false } }],
    [installation, { ...repo, archived: true }],
    [{ ...installation, suspended_at: "now" }, repo],
  ])(
    "requires live user and installation write access",
    async (grant, repository) => {
      access(grant, repository);
      await expect(syncTree(token, source)).rejects.toThrow(GitHubImportError);
      expect(request.mock.calls.length).toBeLessThanOrEqual(2);
    },
  );
  it.each([
    { ...listing, truncated: true },
    { ...listing, tree: [file, file] },
    { ...listing, tree: [{ ...file, path: "../outside.md" }] },
    { ...listing, tree: [{ ...file, sha: "invalid" }] },
  ])("fails closed on incomplete or unsafe listings", async (tree) => {
    snapshot(tree);
    await expect(syncTree(token, source)).rejects.toThrow(GitHubImportError);
  });
  it("rejects a renamed or replaced repository", async () => {
    snapshot();
    await expect(
      syncTree(token, { ...source, repositoryId: "456" }),
    ).rejects.toThrow(GitHubImportError);
  });
  it("reads immutable UTF-8 bytes including BOM and line endings", async () => {
    respond(blob);
    await expect(
      syncRead(token, source.repository, change.path, sha),
    ).resolves.toBe(text);
    expect(request.mock.calls[0][0]).toBe(
      "https://api.github.com/repos/org/docs/git/blobs/" + sha,
    );
  });
  it.each([
    { ...blob, sha: next },
    { ...blob, size: 1, content: "YQ==" },
    { ...blob, size: 1, content: "/w==" },
  ])("rejects mismatched or corrupted blobs", async (response) => {
    respond(response);
    await expect(
      syncRead(token, source.repository, change.path, sha),
    ).rejects.toThrow(GitHubImportError);
  });
  it("creates and updates notes atomically under an immutable ref and head", async () => {
    snapshot();
    respond(ref, { data: { createCommitOnBranch: { commit: { oid: next } } } });
    const changes = [change, { path: "notes/new/plan.md", contentMd: text }];
    await expect(syncCommit(token, source, head, changes)).resolves.toBe(next);
    expect(request).toHaveBeenCalledTimes(7);
    const body = JSON.parse(String(request.mock.calls[6][1]?.body));
    expect(body.query).toContain("mutation SyncMarkdown");
    expect(body.variables.input).toEqual({
      branch: { id: "ref" },
      expectedHeadOid: head,
      message: { headline: expect.any(String) },
      fileChanges: {
        additions: changes.map(({ path, contentMd }) => ({
          path,
          contents: Buffer.from(contentMd).toString("base64"),
        })),
      },
    });
  });
  it.each([
    "notes2/outside.md",
    "notes/../outside.md",
    "notes/%2e%2e/foo.md",
    "notes/.git/foo.md",
    "notes/other.txt",
  ])("rejects unsafe destination %s", async (path) => {
    await expect(
      syncCommit(token, source, head, [{ ...change, path }]),
    ).rejects.toThrow(GitHubImportError);
    expect(request).not.toHaveBeenCalled();
  });
  it("rejects duplicate paths, collisions, malformed text and excessive batches before fetching", async () => {
    for (const batch of [
      [],
      [change, change],
      [change, { ...change, path: "notes/one.md/b.md" }],
      [{ ...change, contentMd: "\uD800" }],
      [{ ...change, contentMd: "\0" }],
      Array(11).fill(change),
    ]) {
      await expect(syncCommit(token, source, head, batch)).rejects.toThrow(
        GitHubImportError,
      );
    }
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    { ...file, mode: "120000" },
    { ...file, mode: "100755" },
    { ...file, size: MAX_MARKDOWN_BYTES + 1 },
    { ...dir, path: file.path },
  ])("never overwrites skipped entries", async (entry) => {
    snapshot({ ...listing, tree: [entry] });
    await expect(syncCommit(token, source, head, [change])).rejects.toThrow(
      GitHubImportError,
    );
    expect(request).toHaveBeenCalledTimes(5);
  });
  it("does not create files through symlinks", async () => {
    snapshot({ ...listing, tree: [{ ...file, mode: "120000", path: "link" }] });
    await expect(
      syncCommit(token, source, head, [
        { ...change, path: "notes/link/one.md" },
      ]),
    ).rejects.toThrow(GitHubImportError);
    expect(request).toHaveBeenCalledTimes(5);
  });
  it("rejects a moved head before issuing a mutation", async () => {
    snapshot();
    await expect(syncCommit(token, source, next, [change])).rejects.toThrow(
      /branch changed/,
    );
    expect(request).toHaveBeenCalledTimes(5);
  });
  it("does not retry a mutation after losing the response", async () => {
    snapshot();
    respond(ref);
    await expect(syncCommit(token, source, head, [change])).rejects.toThrow(
      /Could not confirm/,
    );
    expect(request).toHaveBeenCalledTimes(7);
  });
});
