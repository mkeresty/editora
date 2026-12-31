import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GitHubImportError } from "@/lib/github/import";
import {
  disconnectGithub,
  importGithubAction,
  publishGithubAction,
  prepareGithubFileAction,
} from "./actions";

const mocks = vi.hoisted(() => ({
  context: vi.fn<() => Promise<{ userId: string }>>(),
  canImport: vi.fn<typeof import("@/lib/github/source").canImportRepository>(),
  token: vi.fn<typeof import("@/lib/github/auth").getGithubToken>(),
  clear: vi.fn<typeof import("@/lib/github/auth").clearGithubToken>(),
  read: vi.fn<typeof import("@/lib/github/import").readGithubMarkdown>(),
  inspect: vi.fn<typeof import("@/lib/github/import").inspectNewGithubPath>(),
  note: vi.fn<typeof import("@/lib/github/source").readUnlinkedNote>(),
  publish: vi.fn<typeof import("@/lib/github/source").publishRepositoryFile>(),
  store: vi.fn<typeof import("@/lib/github/source").importRepositoryFile>(),
  redirect: vi.fn<(path: string) => never>(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/workspaces/context", () => ({
  getWorkspaceContext: mocks.context,
}));
vi.mock("@/lib/github/auth", () => ({
  getGithubToken: mocks.token,
  clearGithubToken: mocks.clear,
}));
vi.mock("@/lib/github/import", async (original) => ({
  ...(await original<typeof import("@/lib/github/import")>()),
  readGithubMarkdown: mocks.read,
  inspectNewGithubPath: mocks.inspect,
}));
vi.mock("@/lib/github/source", () => ({
  canImportRepository: mocks.canImport,
  importRepositoryFile: mocks.store,
  publishRepositoryFile: mocks.publish,
  readUnlinkedNote: mocks.note,
}));

const userId = "authenticated-owner";
const workspaceId = crypto.randomUUID();
const documentId = crypto.randomUUID();
const token = "synthetic-session-token";
const file = {
  repositoryId: "203",
  repository: "editorial/guides",
  branch: "drafts",
  path: "docs/guide.md",
  commitSha: "a".repeat(40),
  blobSha: "b".repeat(40),
  title: "Guide",
  contentMd: "# Guide\nRemote text\n",
};

function submit(branch = " drafts ") {
  const form = new FormData();
  form.set("repository", " editorial/guides ");
  form.set("branch", branch);
  form.set("path", " docs/guide.md ");
  // Neither form fields nor the client's prior result are authoritative.
  form.set("workspaceId", "different-workspace");
  form.set("userId", "different-user");
  form.set("token", "different-token");
  return importGithubAction(
    workspaceId,
    {
      documentId: "different-document",
      title: "Previous",
      source: {
        repository: file.repository,
        branch: file.branch,
        path: file.path,
      },
      upstreamChanged: false,
      changes: [],
    },
    form,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ userId });
  mocks.canImport.mockResolvedValue(true);
  mocks.token.mockResolvedValue(token);
  mocks.read.mockResolvedValue(file);
  mocks.store.mockResolvedValue({ created: true, documentId });
  mocks.redirect.mockImplementation(() => {
    throw new Error("NEXT_REDIRECT");
  });
});

describe("GitHub import actions", () => {
  it("preserves a sign-in redirect before checking workspace or GitHub access", async () => {
    mocks.context.mockRejectedValue(new Error("Sign in"));
    await expect(submit()).rejects.toThrow("Sign in");
    expect(mocks.canImport).not.toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });

  it("does not read a token or repository when the user is not the workspace owner", async () => {
    mocks.canImport.mockResolvedValue(false);
    expect(await submit()).toEqual({ error: expect.stringMatching(/owner/) });
    expect(mocks.canImport).toHaveBeenCalledExactlyOnceWith(
      userId,
      workspaceId,
    );
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("rejects missing or expired workspace credentials before contacting GitHub", async () => {
    mocks.token.mockResolvedValue(null);
    expect(await submit()).toEqual({
      error: expect.stringMatching(/reconnect/),
    });
    expect(mocks.token).toHaveBeenCalledExactlyOnceWith(userId, workspaceId);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("forwards the pinned file for the session owner and opens only the created document", async () => {
    await expect(submit()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(token, {
      repository: file.repository,
      path: file.path,
      branch: file.branch,
    });
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith(
      userId,
      workspaceId,
      file,
    );
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(
      "/app/doc/" + documentId,
    );
  });

  it("does not navigate or expose repository contents after workspace access changes during the read", async () => {
    mocks.store.mockResolvedValue(null);
    expect(await submit("  ")).toEqual({
      error: expect.stringMatching(/access changed/i),
    });
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(token, {
      repository: file.repository,
      path: file.path,
      branch: undefined,
    });
    expect(mocks.store).toHaveBeenCalledExactlyOnceWith(
      userId,
      workspaceId,
      file,
    );
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("compares a repeat import from GitHub to the local draft with no second write or redirect", async () => {
    mocks.store.mockResolvedValue({
      created: false,
      documentId,
      title: "Local title",
      upstreamChanged: true,
      local: "# Guide\nLocal text\n",
    });
    expect(await submit()).toEqual({
      documentId,
      source: {
        repository: file.repository,
        branch: file.branch,
        path: file.path,
      },
      title: "Local title",
      upstreamChanged: true,
      changes: [
        { kind: "context", text: "# Guide" },
        { kind: "removed", text: "Remote text" },
        { kind: "added", text: "Local text" },
      ],
    });
    expect(mocks.store).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("distinguishes identical drafts from comparisons too large to preview", async () => {
    const existing = {
      created: false as const,
      documentId,
      title: "Guide",
      upstreamChanged: false,
    };
    mocks.store
      .mockResolvedValueOnce({ ...existing, local: file.contentMd })
      .mockResolvedValueOnce({ ...existing, local: "x".repeat(500_001) });
    expect(await submit()).toEqual({
      documentId,
      source: {
        repository: file.repository,
        branch: file.branch,
        path: file.path,
      },
      title: "Guide",
      upstreamChanged: false,
      changes: [],
    });
    expect(await submit()).toEqual({
      documentId,
      source: {
        repository: file.repository,
        branch: file.branch,
        path: file.path,
      },
      title: "Guide",
      upstreamChanged: false,
      changes: null,
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("shows actionable adapter errors without touching storage", async () => {
    const message = "Reconnect GitHub and try again.";
    mocks.read.mockRejectedValue(new GitHubImportError(message));
    expect(await submit()).toEqual({ error: message });
    expect(mocks.store).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("keeps unexpected provider and database diagnostics out of action results", async () => {
    for (const adapter of [mocks.read, mocks.store]) {
      adapter.mockRejectedValueOnce(new Error("sensitive backend diagnostics"));
      expect(await submit()).toEqual({
        error:
          "Could not finish the import. Check the workspace before retrying.",
      });
    }
    expect(mocks.store).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("clears GitHub credentials before returning to the workspace", async () => {
    await expect(disconnectGithub()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.clear).toHaveBeenCalledBefore(mocks.redirect);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/app");
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });
});

describe("publisher form boundaries", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("only offers approval after independent authorization and a reviewable diff", async () => {
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    mocks.store.mockResolvedValue({
      created: false,
      documentId,
      title: "Guide",
      local: "Edited",
      upstreamChanged: false,
    });
    mocks.token.mockResolvedValueOnce(token).mockResolvedValueOnce(null);
    expect(await submit()).not.toHaveProperty("review");
    mocks.token
      .mockResolvedValueOnce(token)
      .mockResolvedValueOnce("writer-credential");
    const result = await submit();
    expect(result).toMatchObject({
      review: {
        repository: file.repository,
        path: file.path,
        branch: file.branch,
        commitSha: file.commitSha,
        receipt: expect.stringMatching(/^ed1:/),
      },
    });
    expect(JSON.stringify(result)).not.toContain("writer-credential");
    expect(mocks.token).toHaveBeenLastCalledWith(userId, workspaceId, true);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("requires an explicit approval and uses only the publisher cookie", async () => {
    const form = new FormData();
    form.set("receipt", "sealed");
    form.set("token", "ignored");
    form.set("contentMd", "ignored");
    const publish = () => publishGithubAction(workspaceId, null, form);
    expect(await publish()).toMatchObject({
      error: expect.stringMatching(/approve/),
    });
    expect(mocks.token).not.toHaveBeenCalled();
    form.set("approve", "yes");
    mocks.token.mockResolvedValueOnce(null);
    expect(await publish()).toMatchObject({
      error: expect.stringMatching(/Reconnect/),
    });
    expect(mocks.publish).not.toHaveBeenCalled();
    mocks.token.mockResolvedValueOnce("writer");
    mocks.publish.mockResolvedValueOnce(file.commitSha);
    expect(await publish()).toEqual({ commit: file.commitSha });
    expect(mocks.token).toHaveBeenLastCalledWith(userId, workspaceId, true);
    expect(mocks.publish).toHaveBeenCalledExactlyOnceWith(
      userId,
      workspaceId,
      "writer",
      "sealed",
    );
    mocks.publish.mockRejectedValueOnce(new Error("private diagnostics"));
    expect(await publish()).toMatchObject({
      error: expect.stringMatching(/Check GitHub/),
    });
  });
});

describe("new Markdown destination", () => {
  const target = {
    repository: file.repository,
    repositoryId: file.repositoryId,
    branch: file.branch,
    path: "notes/weekly/status.md",
    commitSha: file.commitSha,
    blobSha: null,
  };
  beforeEach(() => {
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    mocks.inspect.mockResolvedValue(target);
    mocks.note.mockResolvedValue({ title: "Status", contentMd: "# Saved\n" });
  });
  afterEach(() => vi.unstubAllEnvs());
  function preview(duplicate = false) {
    const form = new FormData();
    form.set("repository", target.repository);
    form.set("documentId", documentId);
    form.set("path", target.path);
    form.set("contentMd", "Untrusted replacement");
    if (duplicate) form.append("path", "other.md");
    return prepareGithubFileAction(workspaceId, null, form);
  }
  it("uses the stored draft and the resolved default branch without publishing", async () => {
    mocks.token
      .mockResolvedValueOnce("read-only")
      .mockResolvedValueOnce("publish-token");
    const result = await preview();
    expect(mocks.inspect).toHaveBeenCalledWith("read-only", {
      repository: target.repository,
      path: target.path,
      branch: undefined,
    });
    expect(mocks.note).toHaveBeenCalledWith(userId, workspaceId, documentId);
    expect(result).toMatchObject({
      title: "Status",
      contentMd: "# Saved\n",
      review: {
        path: target.path,
        branch: file.branch,
        receipt: expect.stringMatching(/^ed1:/),
      },
    });
    expect(JSON.stringify(result)).not.toContain("publish-token");
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("requires an owner and both authorizations before inspecting the repo", async () => {
    mocks.canImport.mockResolvedValueOnce(false);
    expect(await preview()).toHaveProperty("error");
    expect(mocks.token).not.toHaveBeenCalled();
    mocks.token.mockResolvedValueOnce(null);
    expect(await preview()).toHaveProperty("error");
    mocks.token.mockResolvedValueOnce(token).mockResolvedValueOnce(null);
    expect(await preview()).toHaveProperty("error");
    expect(await preview(true)).toHaveProperty("error");
    expect(mocks.inspect).not.toHaveBeenCalled();
    expect(mocks.note).not.toHaveBeenCalled();
  });
  it("rejects unavailable, empty, oversized and binary drafts", async () => {
    mocks.note.mockResolvedValueOnce(null);
    expect(await preview()).toHaveProperty("error");
    for (const contentMd of ["  ", "x\0x", "木".repeat(180000)]) {
      mocks.note.mockResolvedValueOnce({ title: "Draft", contentMd });
      expect(await preview()).toHaveProperty("error");
    }
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
