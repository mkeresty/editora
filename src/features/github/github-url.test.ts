import { expect, it } from "vitest";
import { githubRepositoryUrl } from "./github-url";

it("opens a repository, its root and nested Markdown on the selected branch", () => {
  const repo = "owner/my.notes";
  const base = "https://github.com/owner/my.notes";
  expect(githubRepositoryUrl(repo)).toBe(base);
  expect(
    githubRepositoryUrl(repo, { branch: "main", kind: "tree", path: "" }),
  ).toBe(base + "/tree/main");
  expect(
    githubRepositoryUrl(repo, {
      branch: "feature/one",
      kind: "blob",
      path: "my notes/é #?%.md",
    }),
  ).toBe(base + "/blob/feature/one/my%20notes/%C3%A9%20%23%3F%25.md");
});

it.each([
  "../repo",
  "user/.",
  "user/repo/path",
  "user/repo#ref",
  "evil.com@foo/bar",
  "user//repo",
  "user/%2e%2e",
])("rejects invalid repository %j", (repo) => {
  expect(githubRepositoryUrl(repo)).toBeNull();
});

it.each(["", "../x", "notes/../x", "/x", "x\\y"])(
  "rejects invalid file path %j",
  (path) => {
    expect(
      githubRepositoryUrl("owner/repo", { kind: "blob", branch: "main", path }),
    ).toBeNull();
  },
);
