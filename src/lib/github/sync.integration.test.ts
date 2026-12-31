import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { document, workspace, workspaceMember } from "@/db/schema";
import { captureRoom, loadRoom } from "@/lib/collaboration/room";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

vi.mock("./auth", () => ({
  githubConfigured: () => true,
  githubConfig: () => ({ clientId: "test-publisher" }),
}));
vi.mock("./sync-auth", () => ({
  refreshSyncGrant: async (grant: unknown) => grant,
}));
const notify = vi.hoisted(() =>
  vi.fn<(_ids: string[]) => Promise<void>>().mockResolvedValue(undefined),
);
vi.mock("@/lib/collaboration/github-rooms", () => ({
  notifyGithubRooms: notify,
}));

function blob(body: string) {
  return createHash("sha1")
    .update("blob " + Buffer.byteLength(body) + "\0")
    .update(body)
    .digest("hex");
}
const repository = "docs/handbook";
const original = "notes/start.md";
const nested = "notes/guide/next.md";
const remote = new Map([
  [original, "Start"],
  [nested, "Next"],
]);
let head = "1".repeat(40);
function advance() {
  head = blob(head);
  return head;
}
type FileChange = { path: string; contentMd: string };
const commit = vi.fn(
  async (
    _token: string,
    _source: unknown,
    base: string,
    changes: FileChange[],
  ) => {
    expect(base).toBe(head);
    for (const { path, contentMd } of changes) remote.set(path, contentMd);
    return advance();
  },
);
vi.mock("./sync-provider", () => ({
  syncTree: vi.fn(async () => ({
    commitSha: head,
    files: [...remote].map(([path, body]) => ({ path, blobSha: blob(body) })),
  })),
  syncRead: async (_token: string, repo: string, path: string, sha: string) => {
    expect(repo).toBe(repository);
    const body = remote.get(path)!;
    expect(blob(body)).toBe(sha);
    return body;
  },
  syncCommit: commit,
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "automatic GitHub folder sync",
  () => {
    const f = workspaceFixture();

    it("imports a folder, merges inbound changes, pushes edits and drafts, and preserves conflicts and deletions", async () => {
      vi.stubEnv("GITHUB_SYNC_REPOSITORIES", repository);
      const { connectGithubDirectory } = await import("./directories");
      const {
        enableGithubSync,
        runGithubSync,
        stopGithubSync,
        getGithubSyncStates,
      } = await import("./sync");
      const folder = await connectGithubDirectory(
        f.owner,
        f.workspaceId,
        "Handbook",
        {
          repository,
          repositoryId: "135",
          branch: "main",
          directory: "notes",
        },
      );
      const token = "ghu_synthetic-publisher-token";
      await enableGithubSync(f.owner, f.workspaceId, folder.id, {
        token,
        expiresAt: null,
      });
      const [raw] = await f.db.execute<{ github_sync: string }>(
        sql`select github_sync from folder where id=${folder.id}`,
      );
      expect(raw.github_sync).toMatch(/^ed1:/);
      expect(raw.github_sync).not.toContain(token);
      const state = async () =>
        (await getGithubSyncStates(f.owner, f.workspaceId)).find(
          (s) => s.folderId === folder.id,
        );
      const tick = async () => {
        await runGithubSync();
        return (await state())!;
      };
      const get = async (id: string) =>
        (await f.db.select().from(document).where(eq(document.id, id)))[0];
      const edit = async (id: string, contentMd: string) => {
        await f.db
          .update(document)
          .set({
            contentMd,
            ydocState: null,
            updatedAt: new Date(Date.now() - 60_000),
          })
          .where(eq(document.id, id));
      };
      expect(await getGithubSyncStates(f.editor, f.workspaceId)).toEqual([]);
      await stopGithubSync(f.editor, f.workspaceId, folder.id);
      expect((await state())?.status).toBe("pending");
      const nestedFolder = await connectGithubDirectory(
        f.owner,
        f.workspaceId,
        "Nested",
        {
          repository,
          repositoryId: "135",
          branch: "main",
          directory: "notes/guide",
        },
      );
      await expect(
        enableGithubSync(f.owner, f.workspaceId, nestedFolder.id, {
          token,
          expiresAt: null,
        }),
      ).rejects.toThrow(/Overlapping/);
      const first = await tick();
      expect(first.status).toBe("active");
      expect(first.linked).toHaveLength(2);
      const primary = first.linked.find(
        (link) => link.path === original,
      )!.documentId;
      const secondary = first.linked.find(
        (link) => link.path === nested,
      )!.documentId;
      expect(await get(primary)).toMatchObject({
        contentMd: "Start",
        folderId: folder.id,
      });
      expect((await get(secondary)).contentMd).toBe("Next");
      expect(commit).not.toHaveBeenCalled();

      remote.set(original, "From remote");
      advance();
      await tick();
      const pulled = await get(primary);
      expect(pulled.contentMd).toBe("From remote");
      expect(pulled.ydocState).toBeTruthy();
      const doc = new Y.Doc();
      loadRoom(doc, pulled);
      expect(captureRoom(doc).contentMd).toBe(pulled.contentMd);
      expect(notify).toHaveBeenCalledWith(expect.arrayContaining([primary]));

      await edit(primary, "From editor");
      const local = await f.docs.createDocument({
        userId: f.owner,
        workspaceId: f.workspaceId,
        folderId: folder.id,
        title: "Local note",
      });
      await edit(local.id, "New local body");
      const pushed = await tick();
      expect(remote.get(original)).toBe("From editor");
      const created = pushed.linked.find(
        (link) => link.documentId === local.id,
      )!;
      expect(created.path).toMatch(/^notes\/[^/]+\.md$/i);
      expect(remote.get(created.path)).toBe("New local body");
      const retry = await f.docs.createDocument({
        userId: f.owner,
        workspaceId: f.workspaceId,
        folderId: folder.id,
        title: "Retry",
      });
      await edit(retry.id, "First attempt");
      commit.mockImplementationOnce(async (_token, _source, _head, changes) => {
        for (const change of changes) remote.set(change.path, change.contentMd);
        advance();
        throw new Error("Lost commit response");
      });
      expect((await tick()).status).toBe("error");
      await edit(retry.id, "Subsequent edit");
      const recovered = await tick();
      expect(
        recovered.linked.filter((l) => l.path === "notes/retry.md"),
      ).toEqual([{ path: "notes/retry.md", documentId: retry.id }]);
      await tick();
      expect(remote.get("notes/retry.md")).toBe("Subsequent edit");
      expect(remote.size).toBe(4);
      const writes = commit.mock.calls.length;
      await tick();
      expect(commit).toHaveBeenCalledTimes(writes);

      await edit(primary, "Local conflict");
      remote.set(original, "Remote conflict");
      remote.delete(nested);
      advance();
      const conflicted = await tick();
      expect(conflicted.status).toBe("conflict");
      expect(conflicted.conflicts).toContain(original);
      expect((await get(primary)).contentMd).toBe("Local conflict");
      expect(remote.get(original)).toBe("Remote conflict");
      expect((await get(secondary)).contentMd).toBe("Next");
      expect(remote.has(nested)).toBe(false);
      expect(commit).toHaveBeenCalledTimes(writes);

      await f.db
        .update(workspaceMember)
        .set({ role: "member" })
        .where(eq(workspaceMember.userId, f.owner));
      await edit(local.id, "While revoked");
      await runGithubSync();
      expect(commit).toHaveBeenCalledTimes(writes);
      await f.db
        .update(workspaceMember)
        .set({ role: "owner" })
        .where(eq(workspaceMember.userId, f.owner));
      expect((await state())?.status).toBe("error");
      await stopGithubSync(f.owner, f.workspaceId, folder.id);
      await edit(local.id, "After stop");
      await runGithubSync();
      expect(await state()).toBeUndefined();
      expect(remote.get(created.path)).toBe("New local body");
      expect(commit).toHaveBeenCalledTimes(writes);
    });

    it("shares a bounded pass across workspaces even when one has a full backlog", async () => {
      vi.stubEnv("GITHUB_SYNC_REPOSITORIES", "*");
      const { connectGithubDirectory } = await import("./directories");
      const { enableGithubSync, runGithubSync, getGithubSyncStates } =
        await import("./sync");
      const { syncTree } = await import("./sync-provider");
      const add = async (
        userId: string,
        workspaceId: string,
        directory: string,
      ) => {
        const d = await connectGithubDirectory(userId, workspaceId, directory, {
          repository,
          repositoryId: "135",
          branch: "main",
          directory,
        });
        await enableGithubSync(userId, workspaceId, d.id, {
          token: workspaceId,
          expiresAt: null,
        });
      };
      // These are all older than the second owner's new connection. A
      // global oldest-first LIMIT would never pick that new connection.
      for (let i = 0; i < 97; i++)
        await add(f.owner, f.workspaceId, "backlog/" + i);
      const other = crypto.randomUUID();
      await f.db
        .insert(workspace)
        .values({
          id: other,
          createdBy: f.outsider,
          name: "Independent team",
          slug: other,
        });
      await f.db
        .insert(workspaceMember)
        .values({ workspaceId: other, userId: f.outsider, role: "owner" });
      await add(f.outsider, other, "personal");
      const started: string[] = [];
      const barrier = Promise.withResolvers<void>();
      vi.mocked(syncTree).mockImplementation(async (token) => {
        started.push(token);
        await barrier.promise;
        return { commitSha: head, files: [] };
      });
      const now = Date.now();
      const clock = vi.spyOn(Date, "now");
      const pass = runGithubSync();
      try {
        await vi.waitFor(() => expect(started).toHaveLength(2), {
          timeout: 4000,
        });
        expect(started.sort()).toEqual([other, f.workspaceId].sort());
      } finally {
        // Force the dispatch deadline while both transfers are in flight.
        clock.mockReturnValue(now + 60000);
        barrier.resolve();
        await pass;
        clock.mockRestore();
      }
      expect(started).toHaveLength(2);
      expect(
        (await getGithubSyncStates(f.owner, f.workspaceId)).filter(
          (s) => s.status === "active",
        ),
      ).toHaveLength(1);
      const [independent] = await getGithubSyncStates(f.outsider, other);
      expect(independent.status).toBe("active");
      expect(await getGithubSyncStates(f.owner, other)).toEqual([]);
    });
  },
);
