import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/app/github/direct/file/route";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";

const origin = "https://app.example.com";
const workspaceId = crypto.randomUUID();
const auth = vi.hoisted(() => ({ owner: vi.fn(), access: vi.fn() }));
vi.mock("./auth", () => ({
  githubConfig: () => ({ callback: { origin } }),
  githubOwner: auth.owner,
  getGithubToken: auth.access,
}));

const request = vi.fn<typeof fetch>();
const read = {
  workspaceId,
  action: "read",
  repository: "org/repo",
  branch: "main",
  path: "one.md",
};
const sha = "a".repeat(40);
const head = "b".repeat(40);
const root = "c".repeat(40);
const changed = "d".repeat(40);
const raw = "\uFEFF# Grüße  \r\n";
const bytes = Buffer.from(raw);
const save = { ...read, action: "save", sha, markdown: raw + "New  \r\n" };
const file = {
  path: read.path,
  type: "blob",
  mode: "100644",
  sha,
  size: bytes.length,
};
const ref = {
  data: {
    repository: { databaseId: 8, ref: { id: "ref", target: { oid: head } } },
  },
};

function post(data: object, from = origin) {
  return POST(
    new Request(origin + "/app/github/direct/file", {
      method: "POST",
      headers: { origin: from, "content-type": "application/json" },
      body: JSON.stringify(data),
    }),
  );
}
function respond(...values: unknown[]) {
  for (const value of values)
    request.mockResolvedValueOnce(Response.json(value));
}
function granted(push = true, contents = "write") {
  respond(
    {
      total_count: 1,
      installations: [
        { id: 7, account: { login: "org" }, permissions: { contents } },
      ],
    },
    {
      total_count: 1,
      repositories: [{ id: 8, full_name: "org/repo", permissions: { push } }],
    },
    { name: "main", commit: { sha: head, commit: { tree: { sha: root } } } },
  );
}
function readFile() {
  granted();
  respond(
    { sha: root, truncated: false, tree: [file] },
    {
      sha,
      size: bytes.length,
      encoding: "base64",
      content: bytes.toString("base64"),
    },
  );
}
beforeEach(() => {
  auth.owner
    .mockReset()
    .mockResolvedValue({ status: 200, owner: { userId: "owner" } });
  auth.access
    .mockReset()
    .mockImplementation(async (_user, _workspace, writing) =>
      writing ? "publisher" : "reader",
    );
  request.mockReset().mockRejectedValue(new Error("private diagnostic"));
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());

it("rejects foreign origins, non-owners and expired publisher sessions before GitHub", async () => {
  expect((await post(save, "https://other.example.com")).status).toBe(403);
  expect(auth.owner).not.toHaveBeenCalled();
  auth.owner.mockResolvedValueOnce({ status: 403 });
  expect((await post(read)).status).toBe(403);
  expect(auth.access).not.toHaveBeenCalled();
  auth.access.mockResolvedValueOnce(null);
  const response = await post(save);
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(request).not.toHaveBeenCalled();
});

it("rejects traversal, malformed snapshots and unsafe drafts locally", async () => {
  for (const invalid of [
    { path: "../test.md" },
    { path: "file.txt" },
    { branch: "" },
    { sha: "invalid" },
    { markdown: "\0" },
    { markdown: "\ud800" },
    { markdown: "a".repeat(MAX_MARKDOWN_BYTES + 1) },
  ]) {
    expect((await post({ ...save, ...invalid })).status).toBe(400);
  }
  expect(request).not.toHaveBeenCalled();
});

it("lists regular Markdown files with full paths from a selected directory", async () => {
  granted();
  respond(
    {
      sha: root,
      truncated: false,
      tree: [{ path: "notes", type: "tree", mode: "040000", sha: changed }],
    },
    {
      sha: changed,
      truncated: false,
      tree: [
        file,
        { ...file, path: "exec.md", mode: "100755" },
        { ...file, path: "link.md", mode: "120000" },
      ],
    },
  );
  const response = await post({ ...read, action: "list", path: "notes" });
  expect(await response.json()).toEqual({ files: ["notes/one.md"] });
  expect(auth.access).toHaveBeenCalledWith("owner", workspaceId, false);
});

it("returns only exact Markdown and its blob SHA without caching", async () => {
  readFile();
  const response = await post(read);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ markdown: raw, sha });
  for (const [url, options] of request.mock.calls) {
    expect(String(url)).toMatch(/^https:\/\/api.github.com\//);
    expect(options?.cache).toBe("no-store");
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Bearer reader",
    );
  }
});

it.each([
  [false, "write"],
  [true, "read"],
] as const)(
  "requires push and publisher contents write (%s, %s)",
  async (push, contents) => {
    granted(push, contents);
    expect((await post(save)).status).toBe(422);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it("rejects stale blobs and branch races without a mutation", async () => {
  readFile();
  expect((await post({ ...save, sha: changed })).status).toBe(409);
  readFile();
  respond({
    data: {
      repository: {
        databaseId: 8,
        ref: { id: "ref", target: { oid: changed } },
      },
    },
  });
  expect((await post(save)).status).toBe(409);
  expect(
    request.mock.calls.some(([, opts]) =>
      String(opts?.body).includes("mutation"),
    ),
  ).toBe(false);
});

it("checks the exact branch head and commits only the requested bytes", async () => {
  readFile();
  respond(ref, {
    data: {
      createCommitOnBranch: { commit: { oid: root, file: { oid: changed } } },
    },
  });
  const response = await post(save);
  expect(await response.json()).toEqual({ sha: changed });
  expect(auth.access).toHaveBeenCalledWith("owner", workspaceId, true);
  const options = request.mock.calls.at(-1)![1]!;
  expect(new Headers(options.headers).get("authorization")).toBe(
    "Bearer publisher",
  );
  expect(JSON.parse(String(options.body)).variables.input).toMatchObject({
    branch: { id: "ref" },
    expectedHeadOid: head,
    fileChanges: {
      additions: [
        {
          path: read.path,
          contents: Buffer.from(save.markdown).toString("base64"),
        },
      ],
    },
  });
});

it("never retries an ambiguous mutation or exposes upstream diagnostics", async () => {
  readFile();
  respond(ref);
  const response = await post(save);
  expect(response.ok).toBe(false);
  expect(await response.text()).not.toContain("private diagnostic");
  expect(
    request.mock.calls.filter(([, opts]) =>
      String(opts?.body).includes("mutation"),
    ),
  ).toHaveLength(1);
});
