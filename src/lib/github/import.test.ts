import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";
import {
  GitHubImportError,
  inspectNewGithubPath,
  readGithubMarkdown,
} from "./import";
import {
  checkBranch,
  commitReviewedDraft,
  createReview,
  openReview,
} from "./publish";

const token = "github-test-token";
const input = { repository: "team/handbook", path: "docs/Plan.Markdown" };
const installation = { id: 12, account: { login: "Team" }, suspended_at: null };
const repository = {
  id: 301,
  full_name: "Team/Handbook",
  default_branch: "main",
};
const commitSha = "a".repeat(40);
const root = "b".repeat(40);
const nested = "c".repeat(40);
const blobSha = "d".repeat(40);
const original = "\uFEFF# Release café 🚀\r\n\r\nText with spaces.  \n";
const installs = { total_count: 1, installations: [installation] };
const repositories = { total_count: 1, repositories: [repository] };
const tip = {
  name: "main",
  commit: { sha: commitSha, commit: { tree: { sha: root } } },
};
const directory = { type: "tree", path: "docs", mode: "040000", sha: nested };
const first = { sha: root, tree: [directory], truncated: false };

function file(bytes = Buffer.from(original)) {
  const entry = {
    path: "Plan.Markdown",
    mode: "100644",
    type: "blob",
    size: bytes.length,
    sha: blobSha,
  };
  const second = { sha: nested, tree: [entry], truncated: false };
  const blob = {
    sha: blobSha,
    size: bytes.length,
    encoding: "base64",
    content: bytes.toString("base64").replace(/.{60}/g, "$&\n"),
    url: "https://elsewhere.invalid/file",
  };
  return { entry, second, blob };
}

const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("Unexpected request"));
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());

function reply(...responses: unknown[]) {
  for (const response of responses) {
    request.mockResolvedValueOnce(
      response instanceof Response ? response : Response.json(response),
    );
  }
}

describe("GitHub App Markdown import", () => {
  it("checks both paginated user lists and pins the working copy to a regular file at one branch tip", async () => {
    const { second, blob } = file();
    reply(
      Response.json(
        {
          total_count: 2,
          installations: [{ id: 99, account: { login: "unrelated" } }],
        },
        { headers: { Link: '<https://elsewhere.invalid/steal>; rel="next"' } },
      ),
      { ...installs, total_count: 2 },
      {
        total_count: 2,
        repositories: [{ ...repository, full_name: "team/other" }],
      },
      { ...repositories, total_count: 2 },
      tip,
      first,
      second,
      blob,
    );
    await expect(readGithubMarkdown(token, input)).resolves.toEqual({
      repository: "Team/Handbook",
      repositoryId: "301",
      title: "Plan",
      contentMd: original,
      path: input.path,
      branch: "main",
      commitSha,
      blobSha,
    });
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      [
        "/user/installations?per_page=100&page=1",
        "/user/installations?per_page=100&page=2",
        "/user/installations/12/repositories?per_page=100&page=1",
        "/user/installations/12/repositories?per_page=100&page=2",
        "/repos/Team/Handbook/branches/main",
        "/repos/Team/Handbook/git/trees/" + root,
        "/repos/Team/Handbook/git/trees/" + nested,
        "/repos/Team/Handbook/git/blobs/" + blobSha,
      ].map((suffix) => "https://api.github.com" + suffix),
    );
    for (const [, options] of request.mock.calls) {
      expect(options).toMatchObject({
        cache: "no-store",
        redirect: "error",
        credentials: "omit",
        signal: expect.any(AbortSignal),
        headers: {
          Authorization: "Bearer " + token,
          "X-GitHub-Api-Version": "2026-03-10",
        },
      });
      expect(options?.method ?? "GET").toBe("GET");
    }
  });

  it("accepts an explicit nested branch and an executable file at the exact byte limit", async () => {
    const branch = "release/v1";
    const bytes = Buffer.alloc(MAX_MARKDOWN_BYTES, 97);
    const { entry, second, blob } = file(bytes);
    reply(
      installs,
      repositories,
      { ...tip, name: branch },
      first,
      { ...second, tree: [{ ...entry, mode: "100755" }] },
      blob,
    );
    const saved = await readGithubMarkdown(token, { ...input, branch });
    expect(saved.branch).toBe(branch);
    expect(saved.contentMd).toHaveLength(MAX_MARKDOWN_BYTES);
    expect(request.mock.calls[2][0]).toMatch(/branches\/release%2Fv1$/);
  });

  it.each([
    { repository: "https://github.com/team/project" },
    { repository: "name/.." },
    { repository: "owner/name/extra" },
    { repository: "owner/repo?query" },
    { path: "/absolute.md" },
    { path: "docs/../secrets.md" },
    { path: "docs/%2e%2e/x.md" },
    { path: "a\\b.md" },
    { path: "a//b.md" },
    { path: "a\0b.md" },
    { path: ".md" },
    { path: "file.html" },
    { path: "dir/".repeat(16) + "test.md" },
    { branch: "../other" },
    { branch: "-invalid" },
    { branch: "ref.lock" },
    { branch: "bad branch" },
    { branch: "test@{0}" },
    { branch: "refs//heads" },
    { branch: "branch?query" },
  ])("rejects invalid input before fetching %j", async (change) => {
    await expect(
      readGithubMarkdown(token, { ...input, ...change }),
    ).rejects.toThrow(GitHubImportError);
    expect(request).not.toHaveBeenCalled();
  });

  it("does not fetch a repository outside an active user installation", async () => {
    reply({
      total_count: 1,
      installations: [{ ...installation, suspended_at: "yesterday" }],
    });
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(/installed/);
    expect(request).toHaveBeenCalledTimes(1);
    reply(installs, { total_count: 0, repositories: [] });
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(/installed/);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("stops pagination without following arbitrary links or guessing authorization", async () => {
    reply(
      installs,
      ...Array(5).fill({
        total_count: 600,
        repositories: [{ full_name: "unrelated/repo" }],
      }),
    );
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(/too many/);
    expect(request).toHaveBeenCalledTimes(6);
  });

  it.each([
    { mode: "120000" },
    { type: "commit", mode: "160000" },
    { type: "tree", mode: "040000" },
    { size: MAX_MARKDOWN_BYTES + 1 },
    { size: -1 },
    { sha: "../../unexpected" },
    { path: "plan.markdown" },
  ])("rejects an unsafe or missing blob entry %j", async (change) => {
    const { entry, second } = file();
    reply(installs, repositories, tip, first, {
      ...second,
      tree: [{ ...entry, ...change }],
    });
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(
      GitHubImportError,
    );
    expect(request).toHaveBeenCalledTimes(5);
  });

  it.each([
    { truncated: true },
    { sha: nested },
    { tree: [{ ...directory, mode: "120000", type: "blob" }] },
    { tree: [{ ...directory, mode: "160000", type: "commit" }] },
  ])("fails closed on unsafe ancestor trees %j", async (change) => {
    reply(installs, repositories, tip, { ...first, ...change });
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(
      GitHubImportError,
    );
    expect(request).toHaveBeenCalledTimes(4);
  });

  it.each([
    { sha: root },
    { size: 1 },
    { encoding: "raw" },
    { content: "not valid base64!!" },
  ])("rejects inconsistent or malformed blob data %j", async (change) => {
    const { second, blob } = file();
    reply(installs, repositories, tip, first, second, { ...blob, ...change });
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(
      GitHubImportError,
    );
  });

  it.each([
    [Buffer.from("plain\0binary"), /binary/],
    [Buffer.from([0xc3, 0x28]), /UTF-8/],
  ] as const)(
    "applies local Markdown validation to %j",
    async (bytes, message) => {
      const { second, blob } = file(bytes);
      reply(installs, repositories, tip, first, second, blob);
      await expect(readGithubMarkdown(token, input)).rejects.toThrow(message);
    },
  );

  it("bounds the actual response body independently of declared size", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2 * 1024 * 1024));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    reply(new Response(body, { headers: { "content-length": "1" } }));
    await expect(readGithubMarkdown(token, input)).rejects.toThrow(/too large/);
  });

  it("never exposes OAuth credentials or provider responses in error messages", async () => {
    for (const status of [302, 401, 403, 404, 429, 500]) {
      reply(
        new Response("private draft " + token, {
          status,
          headers: { location: "https://elsewhere.invalid" },
        }),
      );
    }
    request.mockRejectedValueOnce(new Error("private draft " + token));
    reply(new Response("private draft " + token));
    for (let i = 0; i < 8; i++) {
      const error = await readGithubMarkdown(token, input).catch(
        (reason) => reason,
      );
      expect(error).toBeInstanceOf(GitHubImportError);
      expect(error.message).not.toMatch(/private draft|github-test-token/);
    }
    expect(request).toHaveBeenCalledTimes(8);
  });
});

describe("new GitHub Markdown destinations", () => {
  const empty = { sha: nested, truncated: false, tree: [] };
  const target = {
    repository: repository.full_name,
    repositoryId: String(repository.id),
    branch: tip.name,
    path: input.path,
    commitSha,
    blobSha: null,
  };

  it.each(["docs/Plan.Markdown", "docs/new/deep/Plan.Markdown"])(
    "checks each existing directory for %s and never requests a missing blob",
    async (path) => {
      reply(installs, repositories, tip, first, empty);
      await expect(
        inspectNewGithubPath(token, { ...input, path }),
      ).resolves.toEqual({ ...target, path });
      expect(request).toHaveBeenCalledTimes(5);
      expect(request.mock.calls[4][0]).toMatch(
        new RegExp("/git/trees/" + nested + "$"),
      );
    },
  );

  it("accepts a new root file on a non-default branch", async () => {
    const branch = "notes/december";
    const path = "meeting notes.md";
    reply(installs, repositories, { ...tip, name: branch }, first);
    await expect(
      inspectNewGithubPath(token, { ...input, path, branch }),
    ).resolves.toEqual({ ...target, path, branch });
    expect(request.mock.calls[2][0]).toMatch(/branches\/notes%2Fdecember$/);
  });

  it.each([
    ".git/notes.md",
    "docs/.GIT/notes.md",
    "git~1/notes.md",
    "a/../n.md",
    "docs/%2e%2e/Plan.md",
    "a.txt",
  ])("rejects invalid destination %s before network access", async (path) => {
    await expect(
      inspectNewGithubPath(token, { ...input, path }),
    ).rejects.toThrow(GitHubImportError);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { truncated: true },
    { tree: [{}] },
    { tree: [{ ...directory, mode: "120000", type: "blob" }] },
    { tree: [{ ...directory, mode: "160000", type: "commit" }] },
    { tree: [{ ...directory, mode: "100644", type: "blob" }] },
  ])("fails closed when the parent tree is unsafe %j", async (change) => {
    reply(installs, repositories, tip, { ...first, ...change });
    await expect(inspectNewGithubPath(token, input)).rejects.toThrow(
      GitHubImportError,
    );
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("never interprets a 404 from GitHub as proof that a path is free", async () => {
    reply(
      installs,
      repositories,
      tip,
      first,
      new Response(null, { status: 404 }),
    );
    await expect(inspectNewGithubPath(token, input)).rejects.toThrow(
      GitHubImportError,
    );
  });

  it("refuses to review an existing path even if the file is empty", async () => {
    reply(installs, repositories, tip, first, file(Buffer.alloc(0)).second);
    await expect(inspectNewGithubPath(token, input)).rejects.toThrow(
      /already exists/,
    );
    expect(request).toHaveBeenCalledTimes(5);
  });

  describe("publisher recheck", () => {
    const writer = "publisher-token";
    const local = "# Notes\n";
    beforeEach(() => {
      vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    });
    afterEach(() => vi.unstubAllEnvs());
    function review() {
      const { receipt } = createReview(
        "owner",
        "workspace",
        "note",
        writer,
        target,
        local,
      );
      return openReview("owner", "workspace", writer, receipt);
    }
    it("refuses to overwrite a file added after preview or trust a moved branch", async () => {
      reply(installs, repositories, tip, first, file().second);
      await expect(checkBranch(writer, review())).rejects.toThrow(
        /already exists/,
      );
      reply(
        installs,
        repositories,
        { ...tip, commit: { ...tip.commit, sha: "f".repeat(40) } },
        first,
        empty,
      );
      await expect(checkBranch(writer, review())).rejects.toThrow(
        /branch or access/,
      );
      expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
    });
    it("binds creation to the verified ref and original head and returns real commit and blob IDs", async () => {
      const verified = review();
      expect(verified.blobSha).toBeNull();
      const newHead = "e".repeat(40);
      reply(
        installs,
        repositories,
        tip,
        first,
        empty,
        {
          data: {
            repository: {
              databaseId: repository.id,
              ref: { id: "ref-id", target: { oid: commitSha } },
            },
          },
        },
        {
          data: {
            createCommitOnBranch: {
              commit: { oid: newHead, file: { oid: blobSha } },
            },
          },
        },
      );
      const ref = await checkBranch(writer, verified);
      await expect(
        commitReviewedDraft(writer, verified, ref, local),
      ).resolves.toEqual({ commitSha: newHead, blobSha });
      expect(request).toHaveBeenCalledTimes(7);
      expect(
        JSON.parse(String(request.mock.calls[6][1]?.body)).variables.input,
      ).toMatchObject({
        branch: { id: "ref-id" },
        expectedHeadOid: commitSha,
        fileChanges: {
          additions: [
            {
              path: input.path,
              contents: Buffer.from(local).toString("base64"),
            },
          ],
        },
      });
    });
  });
});
