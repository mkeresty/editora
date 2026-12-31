import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";
import { GitHubImportError, listGithubDirectory } from "./import";

const request = vi.fn<typeof fetch>();
const token = "reader";
const input = { repository: "org/docs", directory: "" };
const commitSha = "a".repeat(40);
const root = "b".repeat(40);
const folder = "c".repeat(40);
const leaf = "d".repeat(40);
const installs = {
  total_count: 1,
  installations: [{ id: 2, account: { login: "Org" } }],
};
const repos = {
  total_count: 1,
  repositories: [{ id: 111, full_name: "Org/docs", default_branch: "main" }],
};
const tip = {
  name: "main",
  commit: { sha: commitSha, commit: { tree: { sha: root } } },
};
const dir = { path: "notes", type: "tree", mode: "040000", sha: folder };
const blob = {
  path: "diagram.md",
  type: "blob",
  mode: "100644",
  size: 10,
  sha: "e".repeat(40),
};
const tree = (sha: string, ...entries: unknown[]) => ({
  sha,
  tree: entries,
  truncated: false,
});

function respond(...values: unknown[]) {
  for (const value of values)
    request.mockResolvedValueOnce(Response.json(value));
}
beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("private diagnostic"));
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());

describe("GitHub directory browser", () => {
  it("lists the selected subtree at an immutable commit and never fetches file bodies", async () => {
    const branch = "release/v1";
    const directory = "notes/Design docs";
    respond(
      installs,
      repos,
      { ...tip, name: branch },
      tree(root, dir, { ...dir, path: "notes-other" }),
      tree(folder, { ...dir, path: "Design docs", sha: leaf }),
      tree(
        leaf,
        {
          ...blob,
          path: "subfolder/Ünicode.MARKDOWN",
          size: MAX_MARKDOWN_BYTES,
        },
        { ...blob, path: "Plan.md", mode: "100755" },
        { ...blob, path: "oversized.md", size: MAX_MARKDOWN_BYTES + 1 },
        { ...blob, path: "shortcut.md", mode: "120000" },
        { ...blob, path: "module.md", type: "commit", mode: "160000" },
        { ...blob, path: "readme.txt" },
        { ...blob, path: ".md" },
        dir,
      ),
    );
    await expect(
      listGithubDirectory(token, { ...input, directory, branch }),
    ).resolves.toEqual({
      repositoryId: "111",
      repository: "Org/docs",
      branch,
      directory,
      commitSha,
      files: [
        "notes/Design docs/Plan.md",
        "notes/Design docs/subfolder/Ünicode.MARKDOWN",
      ],
    });
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      [
        "/user/installations?per_page=100&page=1",
        "/user/installations/2/repositories?per_page=100&page=1",
        "/repos/Org/docs/branches/release%2Fv1",
        "/repos/Org/docs/git/trees/" + root,
        "/repos/Org/docs/git/trees/" + folder,
        "/repos/Org/docs/git/trees/" + leaf + "?recursive=1",
      ].map((path) => "https://api.github.com" + path),
    );
  });

  it("lists the root with its authorized default branch and allows empty directories", async () => {
    respond(installs, repos, tip, tree(root));
    await expect(listGithubDirectory(token, input)).resolves.toEqual({
      repositoryId: "111",
      repository: "Org/docs",
      branch: "main",
      directory: "",
      commitSha,
      files: [],
    });
    expect(request.mock.calls.at(-1)?.[0]).toBe(
      "https://api.github.com/repos/Org/docs/git/trees/" +
        root +
        "?recursive=1",
    );
  });

  it.each([
    "/absolute",
    "notes/../private",
    "notes/.Git",
    "docs//bad",
    "a%2fb",
    "a\\b",
    "foo/".repeat(15) + "deep",
  ])(
    "rejects invalid directory %s before network access",
    async (directory) => {
      await expect(
        listGithubDirectory(token, { ...input, directory }),
      ).rejects.toThrow(GitHubImportError);
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("checks repository authorization even when listing the root", async () => {
    respond(installs, { total_count: 0, repositories: [] });
    await expect(listGithubDirectory(token, input)).rejects.toThrow(
      /installed/,
    );
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    tree(root),
    tree(root, { ...dir, mode: "160000", type: "commit" }),
    tree(root, { ...dir, mode: "120000", type: "blob" }),
    tree(root, { ...dir, mode: "100644", type: "blob" }),
    { ...tree(root, dir), truncated: true },
  ])(
    "does not descend into missing, non-directory or incomplete entries %#",
    async (response) => {
      respond(installs, repos, tip, response);
      await expect(
        listGithubDirectory(token, { ...input, directory: "notes" }),
      ).rejects.toThrow(GitHubImportError);
      expect(request).toHaveBeenCalledTimes(4);
    },
  );

  it.each([
    tree(leaf, blob),
    { ...tree(root, blob), truncated: true },
    tree(root, { ...blob, path: "../elsewhere.md" }),
    tree(root, { ...blob, path: "/outside.md" }),
    tree(root, { ...blob, size: -1 }),
    tree(root, blob, blob),
  ])(
    "does not return mismatched, partial or unsafe listings %#",
    async (response) => {
      respond(installs, repos, tip, response);
      await expect(listGithubDirectory(token, input)).rejects.toThrow(
        GitHubImportError,
      );
    },
  );

  it("accepts 499 Markdown files and fails rather than returning a partial list at 500", async () => {
    const entries = Array.from({ length: 500 }, (_, index) => ({
      ...blob,
      path: index + ".md",
    }));
    respond(
      installs,
      repos,
      tip,
      tree(root, ...entries.slice(0, 499)),
      installs,
      repos,
      tip,
      tree(root, ...entries),
    );
    expect((await listGithubDirectory(token, input)).files).toHaveLength(499);
    await expect(listGithubDirectory(token, input)).rejects.toThrow(
      /fewer than 500/,
    );
  });

  it("redacts transport errors", async () => {
    await expect(listGithubDirectory(token, input)).rejects.toThrow(
      "Could not list the GitHub directory. Try again.",
    );
  });
});
